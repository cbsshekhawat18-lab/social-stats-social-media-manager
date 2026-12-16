# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Telegram bot API.

    GET    /api/telegram/bot/                  the workspace's bot (or connected=false)
    POST   /api/telegram/bot/                  {token} — connect or replace the bot
    DELETE /api/telegram/bot/                  disconnect
    POST   /api/telegram/bot/test/             getMe + webhook status
    POST   /api/telegram/bot/refresh_webhook/  register the webhook again
    POST   /api/telegram/webhook/<key>/        Telegram → us (secret header)

The token is write-only: no response ever contains it or the webhook secret.
"""
from __future__ import annotations

import hmac
import logging

from django.conf import settings
from django.db import IntegrityError, transaction
from django.urls import reverse
from django.utils import timezone
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import TelegramBot, TelegramUpdateLog
from .telegram_service import (
    TelegramAuthError, TelegramClient, TelegramError, looks_like_token,
)
from .tenant_mixins import TenantScopedMixin

logger = logging.getLogger(__name__)


def webhook_url_for(bot: TelegramBot) -> str:
    path = reverse('telegram_webhook', args=[bot.webhook_key])
    base = (getattr(settings, 'BACKEND_PUBLIC_URL', '') or '').rstrip('/')
    return f'{base}{path}' if base else path


def bot_data(bot: TelegramBot | None) -> dict:
    if not bot:
        return {'connected': False, 'bot': None}
    return {'connected': True, 'bot': {
        'id': bot.id,
        'bot_id': bot.bot_id,
        'bot_username': bot.bot_username,
        'bot_name': bot.bot_name,
        'link': bot.link,
        'is_active': bot.is_active,
        'has_token': bool(bot.token_encrypted),
        'webhook_url': webhook_url_for(bot),
        'webhook_set_at': bot.webhook_set_at.isoformat() if bot.webhook_set_at else None,
        'last_error': bot.last_error,
        'created_at': bot.created_at.isoformat() if bot.created_at else None,
    }}


def register_webhook(bot: TelegramBot, client: TelegramClient | None = None) -> bool:
    """Point Telegram at this bot's webhook. Needs an https BACKEND_PUBLIC_URL
    (Telegram only calls https). Records the outcome on the bot."""
    base = (getattr(settings, 'BACKEND_PUBLIC_URL', '') or '').strip().rstrip('/')
    if not base.lower().startswith('https://'):
        bot.webhook_set_at = None
        bot.last_error = ('Webhook not registered: set BACKEND_PUBLIC_URL to the public https address of '
                          'this server (Telegram only delivers to https), then press "Register webhook".')
        bot.save(update_fields=['webhook_set_at', 'last_error', 'updated_at'])
        return False
    try:
        (client or TelegramClient(bot.token)).set_webhook(webhook_url_for(bot), bot.webhook_secret)
    except TelegramError as e:
        bot.webhook_set_at = None
        bot.last_error = f'Webhook not registered: {e}'
        bot.save(update_fields=['webhook_set_at', 'last_error', 'updated_at'])
        return False
    bot.webhook_set_at = timezone.now()
    bot.last_error = ''
    bot.save(update_fields=['webhook_set_at', 'last_error', 'updated_at'])
    return True


class _TelegramBase(TenantScopedMixin, APIView):
    def _client_id(self):
        return self.resolved_client_id()

    def _bot(self):
        cid = self._client_id()
        return TelegramBot.objects.filter(client_id=cid).first() if cid else None


class TelegramBotView(_TelegramBase):
    def get(self, request):
        if not self._client_id():
            return Response({'detail': 'No workspace selected.'}, status=400)
        return Response(bot_data(self._bot()))

    def post(self, request):
        client_id = self._client_id()
        if not client_id:
            return Response({'detail': 'No workspace selected.'}, status=400)
        token = str(request.data.get('token') or '').strip()
        if not looks_like_token(token):
            return Response({'token': ["That doesn't look like a bot token. It looks like "
                                       "123456789:AA… and comes from @BotFather."]}, status=400)
        client = TelegramClient(token)
        try:
            me = client.get_me()
        except TelegramAuthError:
            return Response({'token': ['Telegram rejected this token. Copy it again from @BotFather.']},
                            status=400)
        except TelegramError as e:
            return Response({'detail': str(e)}, status=502)
        if not (me or {}).get('is_bot'):
            return Response({'token': ['This token does not belong to a bot.']}, status=400)

        if TelegramBot.objects.filter(bot_id=me['id']).exclude(client_id=client_id).exists():
            return Response({'detail': f'@{me.get("username", "")} is already connected to another '
                                       'workspace. A bot can serve only one workspace.'}, status=409)

        bot = TelegramBot.objects.filter(client_id=client_id).first()
        created = bot is None
        replacing = bool(bot and bot.bot_id and bot.bot_id != me['id'])
        if replacing:
            _forget_webhook(bot)           # release the old bot's webhook
            from .models import _new_webhook_key, _new_webhook_token
            bot.webhook_key, bot.webhook_secret = _new_webhook_key(), _new_webhook_token()
        bot = bot or TelegramBot(client_id=client_id)
        bot.token = token
        bot.bot_id = me['id']
        bot.bot_username = (me.get('username') or '')[:64]
        bot.bot_name = (me.get('first_name') or '')[:200]
        bot.is_active = True
        bot.last_error = ''
        try:
            bot.save()
        except IntegrityError:
            return Response({'detail': 'This bot is already connected to another workspace.'}, status=409)
        register_webhook(bot, client)
        return Response(bot_data(bot), status=201 if created else 200)

    def delete(self, request):
        bot = self._bot()
        if not bot:
            return Response(status=204)
        _forget_webhook(bot)
        bot.delete()
        return Response(status=204)


class TelegramBotTestView(_TelegramBase):
    def post(self, request):
        bot = self._bot()
        if not bot:
            return Response({'detail': 'No Telegram bot connected.'}, status=404)
        client = TelegramClient(bot.token)
        try:
            me = client.get_me()
            info = client.get_webhook_info() or {}
        except TelegramError as e:
            bot.last_error = str(e)
            bot.save(update_fields=['last_error', 'updated_at'])
            return Response({'ok': False, 'detail': str(e)}, status=400)
        expected = webhook_url_for(bot)
        webhook = {
            'registered': bool(info.get('url')) and info.get('url') == expected,
            'pending_updates': info.get('pending_update_count', 0),
            'last_error': info.get('last_error_message', ''),
        }
        return Response({'ok': True, 'bot': {'username': me.get('username'), 'name': me.get('first_name')},
                         'webhook': webhook})


class TelegramBotRefreshWebhookView(_TelegramBase):
    def post(self, request):
        bot = self._bot()
        if not bot:
            return Response({'detail': 'No Telegram bot connected.'}, status=404)
        ok = register_webhook(bot)
        return Response({**bot_data(bot), 'ok': ok}, status=200 if ok else 400)


def _forget_webhook(bot: TelegramBot) -> None:
    try:
        TelegramClient(bot.token).delete_webhook()
    except TelegramError:
        logger.info('Telegram: deleteWebhook failed for bot=%s (ignored)', bot.id)


# ─────────────────────────────────────────────────────────────────────────────
@api_view(['POST'])
@authentication_classes([])
@permission_classes([AllowAny])
def telegram_webhook(request, webhook_key: str):
    """Updates from Telegram. The secret header proves the sender is the
    Telegram we registered the webhook with."""
    from .telegram_tasks import process_telegram_update

    bot = TelegramBot.objects.filter(webhook_key=webhook_key, is_active=True).first()
    if not bot:
        return Response(status=404)
    supplied = request.headers.get('X-Telegram-Bot-Api-Secret-Token', '')
    if not supplied or not hmac.compare_digest(supplied.encode(), bot.webhook_secret.encode()):
        logger.warning('Telegram webhook rejected for bot=%s: bad secret', bot.id)
        return Response(status=403)

    update = request.data if isinstance(request.data, dict) else {}
    try:
        update_id = int(update.get('update_id'))
    except (TypeError, ValueError):
        return Response({'detail': 'update_id missing'}, status=400)
    try:
        with transaction.atomic():
            log = TelegramUpdateLog.objects.create(bot=bot, update_id=update_id, payload=update)
    except IntegrityError:
        return Response({'ok': True, 'duplicate': True})      # redelivery — already queued
    process_telegram_update.delay(log.id)
    return Response({'ok': True})
