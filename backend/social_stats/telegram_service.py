# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Telegram Bot API client, and the adapter that lets the WhatsApp bot engine
run unchanged on Telegram.

TelegramClient
    Thin wrapper over https://core.telegram.org/bots/api. The bot token is
    part of every request URL (`/bot<token>/<method>`), so this module never
    logs a URL, never chains a `requests` exception (its message contains the
    URL) and scrubs the token from every error message it raises.

TelegramBotSender
    Implements the sender interface BotExecutor calls on its `pinbot`
    (send_text, send_image, send_interactive_buttons, …) with Telegram calls:

      buttons / list rows   → inline keyboard; callback_data "b:<id>" / "l:<id>"
                              (ids over 64 bytes: "bh:" / "lh:" + hash, and the
                              tap is matched by the button title instead)
      location request      → reply keyboard with a request_location button
      templates             → the WhatsApp template body rendered as text

    Every message it sends is also copied into the unified inbox.
"""
from __future__ import annotations

import hashlib
import logging
import re
from typing import Any, Optional

import requests
from django.conf import settings
from django.utils import timezone

logger = logging.getLogger(__name__)

MAX_MESSAGE_CHARS = 4096
MAX_CAPTION_CHARS = 1024
MAX_CALLBACK_BYTES = 64
TOKEN_RE = re.compile(r'^\d{3,20}:[A-Za-z0-9_-]{30,64}$')
_TOKEN_LIKE = re.compile(r'\d{3,20}:[A-Za-z0-9_-]{30,64}')
ALLOWED_UPDATES = ['message', 'callback_query']


# ── Errors ────────────────────────────────────────────────────────────────────
class TelegramError(Exception):
    """Base for Telegram failures. The message never contains the token."""

    def __init__(self, message: str, *, status_code: Optional[int] = None, retry_after: Optional[int] = None):
        super().__init__(message)
        self.status_code = status_code
        self.retry_after = retry_after


class TelegramAuthError(TelegramError):
    """401 / 404: the token is wrong or was revoked."""


class TelegramForbiddenError(TelegramError):
    """403: e.g. the user blocked the bot."""


class TelegramRateLimitError(TelegramError):
    """429: too many requests (`retry_after` seconds)."""


class TelegramValidationError(TelegramError):
    """400: Telegram rejected the request (bad chat id, text too long, …)."""


class TelegramNetworkError(TelegramError):
    """Telegram could not be reached."""


class TelegramAPIError(TelegramError):
    """Anything else."""


def looks_like_token(value: str) -> bool:
    return bool(TOKEN_RE.match((value or '').strip()))


# ── Client ────────────────────────────────────────────────────────────────────
class TelegramClient:
    def __init__(self, token: str, base_url: Optional[str] = None, *, timeout=(10, 30)):
        if not token:
            raise TelegramAuthError('No bot token configured')
        self._token = token
        self.base_url = (base_url or getattr(settings, 'TELEGRAM_API_BASE_URL', '')
                         or 'https://api.telegram.org').rstrip('/')
        self.timeout = timeout

    def __repr__(self):
        return '<TelegramClient>'      # never show the token, e.g. in tracebacks

    def _scrub(self, text: Any) -> str:
        out = str(text or '')
        if self._token:
            out = out.replace(self._token, '***')
        return _TOKEN_LIKE.sub('***', out)

    def call(self, method: str, payload: Optional[dict] = None) -> Any:
        """POST one Bot API method and return its `result`."""
        url = f'{self.base_url}/bot{self._token}/{method}'
        logger.info('Telegram %s', method)
        try:
            resp = requests.post(url, json=payload or {}, timeout=self.timeout, allow_redirects=False)
        except requests.RequestException as e:
            # `from None`: the requests exception's text includes the URL (token).
            raise TelegramNetworkError(f'Could not reach Telegram ({type(e).__name__})') from None
        try:
            body = resp.json()
        except ValueError:
            body = None
        if isinstance(body, dict) and body.get('ok'):
            return body.get('result')

        code = (body or {}).get('error_code') if isinstance(body, dict) else None
        code = code or resp.status_code
        desc = self._scrub((body or {}).get('description') if isinstance(body, dict) else '') or f'HTTP {code}'
        logger.warning('Telegram %s failed: %s %s', method, code, desc)
        if code in (401, 404):
            raise TelegramAuthError(f'Telegram rejected the bot token ({desc})', status_code=code)
        if code == 403:
            raise TelegramForbiddenError(f'Telegram refused: {desc}', status_code=code)
        if code == 429:
            retry_after = ((body or {}).get('parameters') or {}).get('retry_after') if isinstance(body, dict) else None
            raise TelegramRateLimitError(f'Telegram rate limit — retry after {retry_after or "a few"} seconds',
                                         status_code=code, retry_after=retry_after)
        if code == 400:
            raise TelegramValidationError(f'Telegram rejected the request: {desc}', status_code=code)
        raise TelegramAPIError(f'Telegram error {code}: {desc}', status_code=code)

    # ── Bot ──────────────────────────────────────────────────────────────
    def get_me(self) -> dict:
        return self.call('getMe')

    def set_webhook(self, url: str, secret_token: str, *, drop_pending_updates: bool = False) -> bool:
        return self.call('setWebhook', {
            'url': url,
            'secret_token': secret_token,
            'allowed_updates': ALLOWED_UPDATES,
            'drop_pending_updates': drop_pending_updates,
        })

    def delete_webhook(self) -> bool:
        return self.call('deleteWebhook', {'drop_pending_updates': False})

    def get_webhook_info(self) -> dict:
        return self.call('getWebhookInfo')

    # ── Messages ─────────────────────────────────────────────────────────
    def send_message(self, chat_id, text: str, *, reply_markup: Optional[dict] = None,
                     disable_preview: bool = True) -> dict:
        """Send text, split into 4096-character messages. The keyboard goes on
        the last part. Returns the last message sent."""
        parts = split_text(text)
        result = {}
        for i, part in enumerate(parts):
            payload = {'chat_id': chat_id, 'text': part,
                       'link_preview_options': {'is_disabled': bool(disable_preview)}}
            if reply_markup is not None and i == len(parts) - 1:
                payload['reply_markup'] = reply_markup
            result = self.call('sendMessage', payload)
        return result

    def _send_media(self, method: str, field: str, chat_id, media: str, caption: Optional[str],
                    reply_markup: Optional[dict] = None, extra: Optional[dict] = None) -> dict:
        caption = caption or ''
        payload = {'chat_id': chat_id, field: media, **(extra or {})}
        overflow = ''
        if len(caption) > MAX_CAPTION_CHARS:
            overflow = caption                  # too long for a caption: send it as text after
        elif caption:
            payload['caption'] = caption
        if reply_markup is not None and not overflow:
            payload['reply_markup'] = reply_markup
        result = self.call(method, payload)
        if overflow:
            result = self.send_message(chat_id, overflow, reply_markup=reply_markup)
        return result

    def send_photo(self, chat_id, photo: str, caption: Optional[str] = None, **kw) -> dict:
        return self._send_media('sendPhoto', 'photo', chat_id, photo, caption, **kw)

    def send_video(self, chat_id, video: str, caption: Optional[str] = None, **kw) -> dict:
        return self._send_media('sendVideo', 'video', chat_id, video, caption, **kw)

    def send_document(self, chat_id, document: str, caption: Optional[str] = None, **kw) -> dict:
        return self._send_media('sendDocument', 'document', chat_id, document, caption, **kw)

    def send_audio(self, chat_id, audio: str, caption: Optional[str] = None, **kw) -> dict:
        return self._send_media('sendAudio', 'audio', chat_id, audio, caption, **kw)

    def answer_callback_query(self, callback_query_id: str, text: Optional[str] = None) -> bool:
        payload = {'callback_query_id': callback_query_id}
        if text:
            payload['text'] = text[:200]
        return self.call('answerCallbackQuery', payload)

    def clear_inline_keyboard(self, chat_id, message_id) -> Any:
        """Remove the buttons from a message once one was tapped."""
        return self.call('editMessageReplyMarkup', {
            'chat_id': chat_id, 'message_id': message_id,
            'reply_markup': {'inline_keyboard': []},
        })


def split_text(text: str, limit: int = MAX_MESSAGE_CHARS) -> list[str]:
    """Split `text` into parts of at most `limit` characters, preferring a
    line break, then a space, near the end of each part."""
    text = text or ''
    if len(text) <= limit:
        return [text]
    parts = []
    rest = text
    while len(rest) > limit:
        window = rest[:limit]
        cut = window.rfind('\n')
        if cut < limit // 2:
            cut = window.rfind(' ')
        if cut < limit // 2:
            cut = limit
        parts.append(rest[:cut].rstrip())
        rest = rest[cut:].lstrip('\n ')
    if rest:
        parts.append(rest)
    return parts


# ── Callback data ─────────────────────────────────────────────────────────────
def callback_data(kind: str, option_id: str) -> str:
    """'b:<id>' / 'l:<id>', or a hashed form when it would exceed Telegram's
    64-byte limit (the tap is then matched by its title)."""
    option_id = str(option_id or '')
    data = f'{kind}:{option_id}'
    if len(data.encode()) <= MAX_CALLBACK_BYTES:
        return data
    digest = hashlib.sha256(option_id.encode()).hexdigest()[:24]
    return f'{kind}h:{digest}'


def parse_callback_data(data: str) -> tuple[str, str, bool]:
    """→ (kind 'b'|'l'|'', id_or_hash, hashed)."""
    kind, _, rest = (data or '').partition(':')
    if kind in ('b', 'l'):
        return kind, rest, False
    if kind in ('bh', 'lh'):
        return kind[0], rest, True
    return '', data or '', False


def _inline_keyboard(kind: str, options: list) -> dict:
    rows = []
    for opt in options:
        title = str(opt.get('title') or opt.get('id') or '')[:64]
        rows.append([{'text': title or '…', 'callback_data': callback_data(kind, opt.get('id') or title)}])
    return {'inline_keyboard': rows}


def _join(*parts) -> str:
    return '\n\n'.join(p.strip() for p in parts if p and str(p).strip())


# ── Templates (rendered as text) ──────────────────────────────────────────────
def _param_text(p) -> str:
    if not isinstance(p, dict):
        return str(p)
    for key in ('text', 'payload'):
        if p.get(key) not in (None, ''):
            return str(p[key])
    for key in ('currency', 'date_time'):
        if isinstance(p.get(key), dict):
            return str(p[key].get('fallback_value') or '')
    return ''


def _fill(text: str, params: list) -> str:
    out = text or ''
    for i, value in enumerate(params, start=1):
        out = out.replace(f'{{{{{i}}}}}', str(value))
    return out


def render_template(client_id: int, name: str, language: str = '', components: Optional[list] = None,
                    *, url_param: Optional[str] = None) -> tuple[str, Optional[dict]]:
    """(text, inline keyboard or None) for a WhatsApp template in this workspace."""
    from .models import WhatsAppTemplate
    qs = WhatsAppTemplate.objects.filter(client_id=client_id, name=name)
    tpl = qs.filter(language=language).first() if language else None
    tpl = tpl or qs.first()
    if not tpl:
        raise TelegramValidationError(f'Template {name!r} was not found in this workspace')

    by_type = {}
    for comp in components or []:
        if isinstance(comp, dict):
            by_type.setdefault(str(comp.get('type') or '').lower(), []).append(comp)
    body_params = [_param_text(p) for c in by_type.get('body', []) for p in (c.get('parameters') or [])]
    header_params = [_param_text(p) for c in by_type.get('header', []) for p in (c.get('parameters') or [])]

    header = tpl.header if isinstance(tpl.header, dict) else {}
    header_text = _fill(header.get('text') or '', header_params) \
        if str(header.get('format') or 'TEXT').upper() == 'TEXT' else ''
    text = _join(header_text, _fill(tpl.body or '', body_params), tpl.footer or '')

    rows = []
    for b in tpl.buttons or []:
        if not isinstance(b, dict):
            continue
        btype = str(b.get('type') or '').upper()
        label = str(b.get('text') or '')[:64]
        if btype == 'URL' and b.get('url'):
            url = b['url'] if url_param is None else _fill(b['url'], [url_param])
            if url.startswith(('https://', 'http://')):
                rows.append([{'text': label or 'Open', 'url': url}])
        elif btype == 'QUICK_REPLY' and label:
            rows.append([{'text': label, 'callback_data': callback_data('b', label)}])
    return text, ({'inline_keyboard': rows} if rows else None)


# ── Inbox mirror ──────────────────────────────────────────────────────────────
def record_inbox_message(client_id: int, chat_id, *, direction: str, content: str,
                         platform_message_id: str = '', contact_name: str = '', contact_handle: str = '',
                         author_name: str = '', sent_by=None, read: bool = True):
    """Copy a Telegram message into the unified inbox (platform='telegram',
    thread = chat id). Returns (conversation, message, created_thread)."""
    from .models import Conversation, Message
    now = timezone.now()
    conv, created = Conversation.objects.get_or_create(
        client_id=client_id, platform='telegram', platform_thread_id=str(chat_id),
        defaults={'type': 'dm', 'contact_name': contact_name[:200], 'contact_handle': contact_handle[:200]},
    )
    msg = Message.objects.create(
        conversation=conv, platform_message_id=str(platform_message_id or '')[:300],
        direction=direction, author_name=(author_name or '')[:200],
        author_handle=(contact_handle if direction == 'inbound' else '')[:200],
        content=content or '', sent_at=now, read_at=now if read else None,
        replied_at=now if direction == 'outbound' else None, sent_by=sent_by,
    )
    fields = ['last_message_preview', 'last_message_at']
    conv.last_message_preview = (content or '')[:500]
    conv.last_message_at = now
    if direction == 'outbound':
        conv.last_outbound_at = now
        fields.append('last_outbound_at')
    if direction == 'inbound' and contact_name and conv.contact_name != contact_name:
        conv.contact_name = contact_name[:200]
        conv.contact_handle = contact_handle[:200]
        fields += ['contact_name', 'contact_handle']
    conv.save(update_fields=fields)
    return conv, msg, created


# ── The bot-engine sender ─────────────────────────────────────────────────────
class TelegramBotSender:
    """Drop-in for the WhatsApp client in BotExecutor (`pinbot=`).

    `to` is the contact's phone field: 'tg:<chat_id>' (a bare chat id works too).
    """
    provider = 'telegram'

    def __init__(self, bot, client: Optional[TelegramClient] = None, *, mirror_to_inbox: bool = True):
        self.bot = bot
        self.client = client or TelegramClient(bot.token)
        self.mirror_to_inbox = mirror_to_inbox

    def __repr__(self):
        return f'<TelegramBotSender bot={getattr(self.bot, "bot_username", "")}>'

    @staticmethod
    def chat_id(to) -> str:
        return str(to or '').removeprefix('tg:')

    def _done(self, to, result, text: str):
        if self.mirror_to_inbox:
            try:
                record_inbox_message(self.bot.client_id, self.chat_id(to), direction='outbound',
                                     content=text, author_name='Bot',
                                     platform_message_id=str((result or {}).get('message_id') or ''))
            except Exception:  # noqa: BLE001 — the message was sent; the copy is best effort
                logger.exception('Telegram: could not copy a bot message to the inbox')
        return result

    def _guard(self, to, fn):
        try:
            return fn()
        except TelegramForbiddenError:
            # The user blocked the bot: stop treating them as reachable.
            from .models import WhatsAppContact
            WhatsAppContact.objects.filter(client_id=self.bot.client_id, phone=f'tg:{self.chat_id(to)}').update(
                opt_in_status='opted_out', opt_out_at=timezone.now(), opt_out_keyword='blocked_bot')
            raise

    @staticmethod
    def _media_url(link, media_id, what: str) -> str:
        if link:
            return link
        if media_id:
            raise TelegramValidationError(
                f'This {what} uses a WhatsApp media id, which Telegram cannot send. Use a public URL instead.')
        raise TelegramValidationError(f'No {what} URL given')

    # ── Interface used by the bot engine ────────────────────────────────
    def send_text(self, to: str, body: str, preview_url: bool = False) -> dict:
        r = self._guard(to, lambda: self.client.send_message(self.chat_id(to), body,
                                                             disable_preview=not preview_url))
        return self._done(to, r, body)

    def send_image(self, to: str, link: Optional[str] = None, media_id: Optional[str] = None,
                   caption: Optional[str] = None) -> dict:
        url = self._media_url(link, media_id, 'image')
        r = self._guard(to, lambda: self.client.send_photo(self.chat_id(to), url, caption))
        return self._done(to, r, _join('[image]', caption))

    def send_video(self, to: str, link: Optional[str] = None, media_id: Optional[str] = None,
                   caption: Optional[str] = None) -> dict:
        url = self._media_url(link, media_id, 'video')
        r = self._guard(to, lambda: self.client.send_video(self.chat_id(to), url, caption))
        return self._done(to, r, _join('[video]', caption))

    def send_document(self, to: str, link: Optional[str] = None, media_id: Optional[str] = None,
                      filename: Optional[str] = None, caption: Optional[str] = None) -> dict:
        url = self._media_url(link, media_id, 'document')
        r = self._guard(to, lambda: self.client.send_document(self.chat_id(to), url, caption))
        return self._done(to, r, _join(f'[document] {filename or ""}'.strip(), caption))

    def send_audio(self, to: str, link: Optional[str] = None, media_id: Optional[str] = None) -> dict:
        url = self._media_url(link, media_id, 'audio')
        r = self._guard(to, lambda: self.client.send_audio(self.chat_id(to), url))
        return self._done(to, r, '[audio]')

    def send_interactive_buttons(self, to: str, body: str, buttons: list,
                                 header: Optional[str] = None, footer: Optional[str] = None) -> dict:
        text = _join(header, body, footer)
        markup = _inline_keyboard('b', buttons or [])
        r = self._guard(to, lambda: self.client.send_message(self.chat_id(to), text, reply_markup=markup))
        return self._done(to, r, text)

    def send_interactive_list(self, to: str, body: str, button: str, sections: list,
                              header: Optional[str] = None, footer: Optional[str] = None) -> dict:
        rows = [row for s in (sections or []) for row in ((s or {}).get('rows') or [])]
        text = _join(header, body, footer)
        markup = _inline_keyboard('l', rows)
        r = self._guard(to, lambda: self.client.send_message(self.chat_id(to), text, reply_markup=markup))
        return self._done(to, r, text)

    def send_location_request(self, to: str, body: str) -> dict:
        markup = {'keyboard': [[{'text': '📍 Send my location', 'request_location': True}]],
                  'one_time_keyboard': True, 'resize_keyboard': True}
        r = self._guard(to, lambda: self.client.send_message(self.chat_id(to), body, reply_markup=markup))
        return self._done(to, r, body)

    def send_text_template(self, to: str, name: str, language: str = '', components: Optional[list] = None) -> dict:
        text, markup = render_template(self.bot.client_id, name, language, components)
        r = self._guard(to, lambda: self.client.send_message(self.chat_id(to), text, reply_markup=markup))
        return self._done(to, r, text)

    def send_cta_url_template(self, to: str, name: str, language: str, body_params: list,
                              url_button_param: str) -> dict:
        components = [{'type': 'body', 'parameters': [{'type': 'text', 'text': str(p)} for p in body_params or []]}]
        text, markup = render_template(self.bot.client_id, name, language, components,
                                       url_param=url_button_param)
        r = self._guard(to, lambda: self.client.send_message(self.chat_id(to), text, reply_markup=markup))
        return self._done(to, r, text)

    def mark_message_read(self, *args, **kwargs) -> dict:
        return {}           # Telegram has no read receipts for bots


def get_telegram_sender(client_id: int) -> TelegramBotSender:
    """The sender for a workspace's active Telegram bot.
    Raises TelegramBot.DoesNotExist when none is connected."""
    from .models import TelegramBot
    return TelegramBotSender(TelegramBot.objects.get(client_id=client_id, is_active=True))
