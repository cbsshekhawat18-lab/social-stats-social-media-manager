# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Processing of Telegram updates (queued by the webhook view).

Each update from a private chat is turned into the WhatsApp Cloud API
message shape the bot engine understands, tagged `_channel: 'telegram'`, and
run through `process_incoming_message` with a TelegramBotSender:

    text                 → {'type': 'text', 'text': {'body': …}}
    /start CODE          → text '/start' + referral {'referral_code': CODE}
    button / list tap    → interactive button_reply / list_reply
                           (hashed ids → text with the button title)
    location             → {'type': 'location', 'location': {…}}
    photo/video/document → {'type': 'image' | 'video' | 'document', …}

/stop opts the contact out (no bot replies until /start). Group and channel
chats are ignored. Every inbound message is copied to the unified inbox; it
counts as unread only when no flow handled it.
"""
from __future__ import annotations

import logging

from celery import shared_task
from django.db import transaction
from django.utils import timezone

logger = logging.getLogger(__name__)

STOP_COMMANDS = ('/stop',)
START_COMMAND = '/start'
OPT_OUT_REPLY = "You won't receive any more messages from us. Send /start to subscribe again."


@shared_task(bind=True, max_retries=0)
def process_telegram_update(self, log_id: int):
    from .models import TelegramUpdateLog

    log = TelegramUpdateLog.objects.select_related('bot').filter(pk=log_id).first()
    if not log or log.processed:
        return
    try:
        if log.bot.is_active:
            handle_update(log.bot, log.payload or {})
        log.processed = True
        log.error = ''
    except Exception as e:  # noqa: BLE001
        logger.exception('Telegram update %s failed for bot=%s', log.update_id, log.bot_id)
        log.error = f'{type(e).__name__}: {str(e)[:500]}'
    log.save(update_fields=['processed', 'error'])


# ─────────────────────────────────────────────────────────────────────────────
def handle_update(bot, update: dict, *, sender=None) -> str:
    """Process one update. Returns what happened (for tests / logs)."""
    from .telegram_service import TelegramBotSender

    sender = sender or TelegramBotSender(bot)

    if update.get('callback_query'):
        return _handle_callback(bot, update['callback_query'], sender)
    message = update.get('message')
    if not message:
        return 'ignored:type'
    chat = message.get('chat') or {}
    if chat.get('type') != 'private':
        return 'ignored:not_private'

    contact = _contact_for(bot, chat, message.get('from') or {})
    payload, preview = to_cloud_payload(message)
    if payload is None:
        return 'ignored:unsupported'
    return _dispatch(bot, contact, payload, preview, sender, message_id=message.get('message_id'))


def _handle_callback(bot, cq: dict, sender) -> str:
    from .telegram_service import TelegramError, parse_callback_data

    message = cq.get('message') or {}
    chat = message.get('chat') or {}
    try:
        sender.client.answer_callback_query(cq.get('id', ''))
    except TelegramError:
        logger.info('Telegram: answerCallbackQuery failed (ignored)')
    if chat.get('type') != 'private':
        return 'ignored:not_private'

    kind, value, hashed = parse_callback_data(cq.get('data') or '')
    title = _button_title(message, cq.get('data') or '') or value
    # Take the buttons away so the same choice can't be tapped twice.
    if message.get('message_id'):
        try:
            sender.client.clear_inline_keyboard(chat.get('id'), message['message_id'])
        except TelegramError:
            logger.info('Telegram: could not clear the inline keyboard (ignored)')

    contact = _contact_for(bot, chat, cq.get('from') or {})
    if not kind or hashed:
        # Unknown data, or an id too long for Telegram: the engine matches the
        # option by its title, exactly as if the user had typed it.
        payload = {'type': 'text', 'text': {'body': title}}
    elif kind == 'b':
        payload = {'type': 'interactive', 'interactive': {
            'type': 'button_reply', 'button_reply': {'id': value, 'title': title}}}
    else:
        payload = {'type': 'interactive', 'interactive': {
            'type': 'list_reply', 'list_reply': {'id': value, 'title': title}}}
    return _dispatch(bot, contact, payload, title, sender, message_id=f'cb-{cq.get("id", "")}')


def _button_title(message: dict, data: str) -> str:
    for row in ((message.get('reply_markup') or {}).get('inline_keyboard') or []):
        for button in row or []:
            if (button or {}).get('callback_data') == data:
                return str(button.get('text') or '')
    return ''


# ─────────────────────────────────────────────────────────────────────────────
def to_cloud_payload(message: dict) -> tuple[dict | None, str]:
    """Telegram message → (WhatsApp Cloud API message, inbox preview).
    (None, '') for message kinds the bot doesn't handle (stickers, polls…)."""
    caption = message.get('caption') or ''
    if 'text' in message:
        text = (message.get('text') or '').strip()
        command, _, arg = text.partition(' ')
        command = command.split('@', 1)[0].lower()          # /start@MyBot → /start
        if command == START_COMMAND:
            payload = {'type': 'text', 'text': {'body': START_COMMAND}}
            if arg.strip():
                payload['referral'] = {'referral_code': arg.strip(), 'source_type': 'telegram_deep_link'}
            return payload, text
        return {'type': 'text', 'text': {'body': text}}, text
    if message.get('location'):
        loc = message['location']
        return {'type': 'location', 'location': {'latitude': loc.get('latitude'),
                                                 'longitude': loc.get('longitude')}}, '[location]'
    if message.get('photo'):
        best = message['photo'][-1]                          # largest size is last
        return {'type': 'image', 'image': {'id': best.get('file_id', ''), 'caption': caption},
                **({'text': {'body': caption}} if caption else {})}, f'[photo] {caption}'.strip()
    for kind, wa_type in (('video', 'video'), ('document', 'document'), ('voice', 'audio'), ('audio', 'audio')):
        if message.get(kind):
            media = message[kind]
            block = {'id': media.get('file_id', ''), 'caption': caption}
            if kind == 'document':
                block['filename'] = media.get('file_name', '')
            return {'type': wa_type, wa_type: block,
                    **({'text': {'body': caption}} if caption else {})}, f'[{kind}] {caption}'.strip()
    if message.get('contact'):
        c = message['contact']
        return {'type': 'contacts', 'contacts': [{
            'name': {'formatted_name': ' '.join(filter(None, [c.get('first_name'), c.get('last_name')]))},
            'phones': [{'phone': c.get('phone_number', '')}],
        }]}, '[contact]'
    return None, ''


def _contact_for(bot, chat: dict, user: dict):
    from .models import WhatsAppContact

    chat_id = str(chat.get('id'))
    name = ' '.join(filter(None, [user.get('first_name') or chat.get('first_name'),
                                  user.get('last_name') or chat.get('last_name')])).strip()
    username = (user.get('username') or chat.get('username') or '')[:64]
    now = timezone.now()
    contact, created = WhatsAppContact.objects.get_or_create(
        client_id=bot.client_id, phone=f'tg:{chat_id}',
        defaults={'channel': 'telegram', 'external_id': chat_id, 'username': username,
                  'name': name[:200], 'opt_in_status': 'opted_in', 'opt_in_source': 'telegram',
                  'opt_in_at': now, 'opt_in_evidence': {'telegram_chat_id': chat_id}},
    )
    fields = ['last_inbound_at', 'last_message_at', 'updated_at']
    contact.last_inbound_at = contact.last_message_at = now
    if not created:
        if username and contact.username != username:
            contact.username = username
            fields.append('username')
        if name and not contact.name:
            contact.name = name[:200]
            fields.append('name')
    contact.save(update_fields=fields)
    return contact


def _inbox_handle(contact) -> str:
    return f'@{contact.username}' if contact.username else contact.chat_id


def _dispatch(bot, contact, payload: dict, preview: str, sender, *, message_id) -> str:
    from .bot_engine import process_incoming_message
    from .inbox_tasks import _emit_message_received_event
    from .telegram_service import record_inbox_message

    chat_id = contact.chat_id
    payload = {**payload, 'from': contact.phone, 'id': f'tg-{chat_id}-{message_id}',
               'timestamp': str(int(timezone.now().timestamp())), '_channel': 'telegram'}
    body = ((payload.get('text') or {}).get('body') or '').strip()
    command = body.split(' ', 1)[0].lower() if body.startswith('/') else ''

    conv, inbox_msg, new_thread = record_inbox_message(
        bot.client_id, chat_id, direction='inbound', content=preview or body,
        platform_message_id=str(message_id or ''), contact_name=contact.display_label,
        contact_handle=_inbox_handle(contact), author_name=contact.display_label, read=False,
    )

    if command in STOP_COMMANDS:
        _opt_out(contact, sender)
        _mark_read(conv, inbox_msg)
        return 'opted_out'
    if command == START_COMMAND and contact.opt_in_status == 'opted_out':
        _opt_in(contact)
    if contact.opt_in_status == 'opted_out':
        # They asked not to hear from the bot; a person may still answer.
        _mark_unread(conv, inbox_msg, contact.client_id, new_thread, _emit_message_received_event)
        return 'unread:opted_out'

    try:
        handled = process_incoming_message(contact.client_id, contact.id, payload, pinbot=sender)
    except Exception:  # noqa: BLE001 — never lose the message; it is in the inbox
        logger.exception('bot engine crashed on a Telegram message for client=%s', contact.client_id)
        handled = False
    if handled:
        _mark_read(conv, inbox_msg)
        return 'handled'
    _mark_unread(conv, inbox_msg, contact.client_id, new_thread, _emit_message_received_event)
    return 'unread'


def _mark_read(conv, inbox_msg) -> None:
    from .models import Message
    Message.objects.filter(pk=inbox_msg.pk).update(read_at=timezone.now())


def _mark_unread(conv, inbox_msg, client_id, new_thread, emit) -> None:
    from django.db.models import F

    from .models import Conversation
    Conversation.objects.filter(pk=conv.pk).update(unread_count=F('unread_count') + 1, is_resolved=False)
    conv.refresh_from_db(fields=['unread_count'])
    transaction.on_commit(lambda: emit(client_id, inbox_msg, 'telegram',
                                       is_new_thread=new_thread or conv.unread_count == 1))


def _opt_out(contact, sender) -> None:
    from .models import BotConversation
    from .security.wa_opt_out import apply_opt_out
    from .telegram_service import TelegramError

    apply_opt_out(contact, keyword='/stop', send_confirmation=False)
    BotConversation.objects.filter(contact=contact, status='active').update(
        status='exited', ended_at=timezone.now())
    try:
        sender.send_text(contact.phone, OPT_OUT_REPLY)
    except TelegramError:
        logger.info('Telegram: opt-out confirmation not delivered (ignored)')


def _opt_in(contact) -> None:
    now = timezone.now()
    contact.opt_in_status = 'opted_in'
    contact.opt_in_source = 'telegram_start'
    contact.opt_in_at = now
    contact.opt_out_at = None
    contact.opt_out_keyword = ''
    contact.save(update_fields=['opt_in_status', 'opt_in_source', 'opt_in_at',
                                'opt_out_at', 'opt_out_keyword', 'updated_at'])
