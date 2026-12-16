# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Telegram bot channel.

The Bot API is faked by patching `requests.post` in telegram_service
(FakeTelegramAPI): every call is recorded and answered like Telegram would.
"""
import json
import logging
import uuid
from unittest.mock import MagicMock, patch

import requests
from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from social_stats.bot_engine import process_incoming_message
from social_stats.bot_engine.executor import BotExecutor
from social_stats.bot_engine.window import in_service_window
from social_stats.bot_models import Lead
from social_stats.bot_views import snapshot_flow
from social_stats.models import (
    BotConversation, BotFlow, Client, Conversation, Message, TelegramBot, TelegramUpdateLog,
    UserProfile, WhatsAppAccount, WhatsAppCampaign, WhatsAppContact, WhatsAppContactList,
    WhatsAppTemplate,
)
from social_stats.telegram_service import (
    TelegramAuthError, TelegramBotSender, TelegramClient, TelegramForbiddenError,
    TelegramNetworkError, TelegramRateLimitError, TelegramValidationError, callback_data,
    split_text,
)
from social_stats.telegram_tasks import handle_update, process_telegram_update, to_cloud_payload
from social_stats.tests.test_bot_engine import FakePinbot, edge, node

TOKEN = '123456789:TEST_fake_token_for_unit_tests_only_x'
OTHER_TOKEN = '987654321:TEST_another_fake_token_for_tests_only'
PUBLIC = 'https://api.example.com'


# ─────────────────────────────────────────────────────────────────────────────
# Fake Bot API
# ─────────────────────────────────────────────────────────────────────────────
class FakeTelegramAPI:
    """Answers Bot API calls made through requests.post."""

    def __init__(self, bot_id=777, username='acme_bot'):
        self.calls = []                  # [(method, payload, url)]
        self.errors = {}                 # method → (status, body)
        self.me = {'id': bot_id, 'is_bot': True, 'username': username, 'first_name': 'Acme'}
        self.webhook_url = ''
        self._next_id = 100

    def __call__(self, url, json=None, timeout=None, allow_redirects=True):
        method = url.rsplit('/', 1)[-1]
        self.calls.append((method, json or {}, url))
        resp = MagicMock()
        if method in self.errors:
            status, body = self.errors[method]
            resp.status_code = status
            resp.json.return_value = body
            return resp
        resp.status_code = 200
        resp.json.return_value = {'ok': True, 'result': self._result(method, json or {})}
        return resp

    def _result(self, method, payload):
        if method == 'getMe':
            return self.me
        if method == 'setWebhook':
            self.webhook_url = payload.get('url', '')
            return True
        if method == 'getWebhookInfo':
            return {'url': self.webhook_url, 'pending_update_count': 0}
        if method in ('deleteWebhook', 'answerCallbackQuery', 'editMessageReplyMarkup'):
            return True
        self._next_id += 1
        return {'message_id': self._next_id, 'chat': {'id': payload.get('chat_id')}}

    def fail(self, method, status, description, **extra):
        self.errors[method] = (status, {'ok': False, 'error_code': status, 'description': description, **extra})

    def sent(self, method=None):
        return [p for m, p, _ in self.calls if method is None or m == method]

    def texts(self):
        return [p['text'] for p in self.sent('sendMessage')]


def api_patch(fake):
    return patch('social_stats.telegram_service.requests.post', side_effect=fake)


def make_client(label='acme'):
    return Client.objects.create(name=label, company=label.title(),
                                 email=f'{label}-{uuid.uuid4().hex[:8]}@x.test')


def make_user(client_obj):
    user = User.objects.create_user(username=f'u-{uuid.uuid4().hex[:12]}', password='x')
    UserProfile.objects.create(user=user, role='client', client=client_obj)
    return user


def api_for(user):
    api = APIClient()
    api.force_authenticate(user=user)
    return api


def make_bot(client_obj, token=TOKEN, bot_id=777, username='acme_bot'):
    bot = TelegramBot(client=client_obj, bot_id=bot_id, bot_username=username)
    bot.token = token
    bot.save()
    return bot


_update_ids = iter(range(1, 10**6))


def tg_text(text, chat_id=5001, chat_type='private', username='asha', first_name='Asha'):
    return {'update_id': next(_update_ids), 'message': {
        'message_id': next(_update_ids), 'date': 1765000000,
        'chat': {'id': chat_id, 'type': chat_type, 'first_name': first_name},
        'from': {'id': chat_id, 'is_bot': False, 'first_name': first_name, 'username': username},
        'text': text,
    }}


def tg_tap(data, keyboard, chat_id=5001, message_id=55):
    return {'update_id': next(_update_ids), 'callback_query': {
        'id': f'cq{next(_update_ids)}', 'data': data,
        'from': {'id': chat_id, 'first_name': 'Asha', 'username': 'asha'},
        'message': {'message_id': message_id, 'chat': {'id': chat_id, 'type': 'private'},
                    'reply_markup': keyboard},
    }}


def publish(client_obj, nodes, edges, **fields):
    fields.setdefault('trigger_type', 'keyword')
    fields.setdefault('trigger_config', {'keywords': ['hi'], 'match_type': 'exact'})
    flow = BotFlow.objects.create(client=client_obj, name=fields.pop('name', 'Flow'), nodes=nodes,
                                  edges=edges, starting_node_id=nodes[0]['id'], **fields)
    snapshot_flow(flow)
    return flow


class TelegramTestCase(TestCase):
    def setUp(self):
        cache.clear()
        self.client_obj = make_client()
        self.bot = make_bot(self.client_obj)
        self.fake = FakeTelegramAPI()
        p = api_patch(self.fake)
        p.start()
        self.addCleanup(p.stop)

    def run_update(self, update):
        return handle_update(self.bot, update)

    def contact(self, chat_id=5001):
        return WhatsAppContact.objects.get(client=self.client_obj, phone=f'tg:{chat_id}')


# ─────────────────────────────────────────────────────────────────────────────
# 1. Client: token secrecy, errors, splitting
# ─────────────────────────────────────────────────────────────────────────────
class ClientTests(TestCase):
    def test_token_never_appears_in_logs_errors_or_repr(self):
        fake = FakeTelegramAPI()
        fake.fail('sendMessage', 400, f'Bad Request: chat not found for bot{TOKEN}')
        client = TelegramClient(TOKEN)
        with api_patch(fake), self.assertLogs('social_stats.telegram_service', level='INFO') as logs:
            client.get_me()
            with self.assertRaises(TelegramValidationError) as ctx:
                client.send_message(1, 'hi')
        self.assertNotIn(TOKEN, '\n'.join(logs.output))
        self.assertNotIn(TOKEN, str(ctx.exception))
        self.assertNotIn(TOKEN.split(':')[1], str(ctx.exception))
        self.assertNotIn(TOKEN, repr(client))
        self.assertIn(TOKEN, fake.calls[0][2])        # it is only in the request URL

    def test_network_errors_do_not_carry_the_url(self):
        client = TelegramClient(TOKEN)
        boom = requests.ConnectionError(f'HTTPSConnectionPool: Max retries exceeded with url: /bot{TOKEN}/getMe')
        with patch('social_stats.telegram_service.requests.post', side_effect=boom):
            with self.assertRaises(TelegramNetworkError) as ctx:
                client.get_me()
        e = ctx.exception
        self.assertNotIn(TOKEN, str(e))
        self.assertIsNone(e.__cause__)
        self.assertTrue(e.__suppress_context__)

    def test_error_mapping(self):
        client = TelegramClient(TOKEN)
        cases = [
            (401, 'Unauthorized', TelegramAuthError),
            (404, 'Not Found', TelegramAuthError),
            (403, 'Forbidden: bot was blocked by the user', TelegramForbiddenError),
            (400, 'Bad Request: message text is empty', TelegramValidationError),
        ]
        for status, desc, exc in cases:
            fake = FakeTelegramAPI()
            fake.fail('sendMessage', status, desc)
            with api_patch(fake), self.assertRaises(exc, msg=status):
                client.send_message(1, 'x')
        fake = FakeTelegramAPI()
        fake.fail('sendMessage', 429, 'Too Many Requests', parameters={'retry_after': 17})
        with api_patch(fake), self.assertRaises(TelegramRateLimitError) as ctx:
            client.send_message(1, 'x')
        self.assertEqual(ctx.exception.retry_after, 17)

    def test_requests_never_follow_redirects(self):
        fake = FakeTelegramAPI()
        with api_patch(fake) as post:
            TelegramClient(TOKEN).get_me()
        self.assertIs(post.call_args.kwargs['allow_redirects'], False)

    def test_long_text_is_split_at_4096_with_the_keyboard_on_the_last_part(self):
        text = '\n'.join(f'Line {i} ' + 'x' * 90 for i in range(120))       # ~12 000 chars
        parts = split_text(text)
        self.assertGreater(len(parts), 2)
        self.assertTrue(all(len(p) <= 4096 for p in parts))
        self.assertEqual(''.join(parts).replace('\n', ''), text.replace('\n', ''))
        fake = FakeTelegramAPI()
        markup = {'inline_keyboard': [[{'text': 'OK', 'callback_data': 'b:OK'}]]}
        with api_patch(fake):
            TelegramClient(TOKEN).send_message(1, text, reply_markup=markup)
        sent = fake.sent('sendMessage')
        self.assertEqual(len(sent), len(parts))
        self.assertEqual([('reply_markup' in p) for p in sent], [False] * (len(parts) - 1) + [True])

    def test_hard_split_without_spaces(self):
        self.assertEqual([len(p) for p in split_text('a' * 9000)], [4096, 4096, 808])

    def test_long_caption_is_sent_as_text(self):
        fake = FakeTelegramAPI()
        with api_patch(fake):
            TelegramClient(TOKEN).send_photo(1, 'https://cdn.example.com/a.jpg', 'c' * 2000)
        self.assertNotIn('caption', fake.sent('sendPhoto')[0])
        self.assertEqual(fake.texts(), ['c' * 2000])


# ─────────────────────────────────────────────────────────────────────────────
# 2. The sender adapter
# ─────────────────────────────────────────────────────────────────────────────
class SenderTests(TelegramTestCase):
    def setUp(self):
        super().setUp()
        self.sender = TelegramBotSender(self.bot)

    def test_buttons_become_an_inline_keyboard(self):
        long_id = 'X' * 80
        self.sender.send_interactive_buttons('tg:42', 'Pick one', [
            {'id': 'BUY', 'title': 'Buy'}, {'id': long_id, 'title': 'Long'}], header='Hello')
        p = self.fake.sent('sendMessage')[0]
        self.assertEqual(p['chat_id'], '42')
        self.assertEqual(p['text'], 'Hello\n\nPick one')
        rows = p['reply_markup']['inline_keyboard']
        self.assertEqual(rows[0], [{'text': 'Buy', 'callback_data': 'b:BUY'}])
        self.assertTrue(rows[1][0]['callback_data'].startswith('bh:'))
        self.assertLessEqual(len(rows[1][0]['callback_data'].encode()), 64)

    def test_list_rows_become_an_inline_keyboard(self):
        self.sender.send_interactive_list('tg:42', 'Choose', 'Menu', [
            {'title': 'A', 'rows': [{'id': 'r1', 'title': 'One'}, {'id': 'r2', 'title': 'Two'}]},
            {'title': 'B', 'rows': [{'id': 'r3', 'title': 'Three'}]}])
        rows = self.fake.sent('sendMessage')[0]['reply_markup']['inline_keyboard']
        self.assertEqual([r[0]['callback_data'] for r in rows], ['l:r1', 'l:r2', 'l:r3'])

    def test_location_request_uses_a_reply_keyboard(self):
        self.sender.send_location_request('tg:42', 'Where are you?')
        markup = self.fake.sent('sendMessage')[0]['reply_markup']
        self.assertTrue(markup['keyboard'][0][0]['request_location'])
        self.assertTrue(markup['one_time_keyboard'])

    def test_templates_are_rendered_as_text(self):
        WhatsAppTemplate.objects.create(
            client=self.client_obj, name='order_update', category='UTILITY', language='en',
            header={'format': 'TEXT', 'text': 'Order {{1}}'}, body='Hi {{1}}, your order is {{2}}.',
            footer='Acme', buttons=[{'type': 'URL', 'text': 'Track', 'url': 'https://acme.test/t/{{1}}'}])
        self.sender.send_text_template('tg:42', 'order_update', 'en', [
            {'type': 'header', 'parameters': [{'type': 'text', 'text': '#77'}]},
            {'type': 'body', 'parameters': [{'type': 'text', 'text': 'Asha'}, {'type': 'text', 'text': 'shipped'}]}])
        p = self.fake.sent('sendMessage')[0]
        self.assertEqual(p['text'], 'Order #77\n\nHi Asha, your order is shipped.\n\nAcme')
        self.sender.send_cta_url_template('tg:42', 'order_update', 'en', ['Asha', 'out'], 'AB12')
        p = self.fake.sent('sendMessage')[1]
        self.assertEqual(p['reply_markup']['inline_keyboard'][0][0]['url'], 'https://acme.test/t/AB12')

    def test_unknown_template_is_an_error(self):
        with self.assertRaises(TelegramValidationError):
            self.sender.send_text_template('tg:42', 'nope', 'en')

    def test_media_needs_a_url(self):
        self.sender.send_image('tg:42', link='https://cdn.example.com/a.jpg', caption='Hi')
        self.assertEqual(self.fake.sent('sendPhoto')[0]['photo'], 'https://cdn.example.com/a.jpg')
        with self.assertRaises(TelegramValidationError):
            self.sender.send_image('tg:42', media_id='wa-media-123')

    def test_bot_messages_are_copied_to_the_inbox(self):
        self.sender.send_text('tg:42', 'Hello there')
        conv = Conversation.objects.get(client=self.client_obj, platform='telegram', platform_thread_id='42')
        msg = conv.messages.get()
        self.assertEqual((msg.direction, msg.content, msg.author_name), ('outbound', 'Hello there', 'Bot'))

    def test_blocked_user_is_opted_out(self):
        contact = WhatsAppContact.objects.create(client=self.client_obj, phone='tg:42', channel='telegram',
                                                 external_id='42', opt_in_status='opted_in')
        self.fake.fail('sendMessage', 403, 'Forbidden: bot was blocked by the user')
        with self.assertRaises(TelegramForbiddenError):
            self.sender.send_text('tg:42', 'hi')
        contact.refresh_from_db()
        self.assertEqual(contact.opt_in_status, 'opted_out')


# ─────────────────────────────────────────────────────────────────────────────
# 3. Payload translation
# ─────────────────────────────────────────────────────────────────────────────
class PayloadTranslationTests(TestCase):
    def test_text_and_commands(self):
        self.assertEqual(to_cloud_payload({'text': 'hello'})[0], {'type': 'text', 'text': {'body': 'hello'}})
        p, _ = to_cloud_payload({'text': '/start promo_7'})
        self.assertEqual(p['text']['body'], '/start')
        self.assertEqual(p['referral']['referral_code'], 'promo_7')
        p, _ = to_cloud_payload({'text': '/start@acme_bot'})
        self.assertNotIn('referral', p)

    def test_location_photo_document(self):
        p, _ = to_cloud_payload({'location': {'latitude': 12.9, 'longitude': 77.6}})
        self.assertEqual(p, {'type': 'location', 'location': {'latitude': 12.9, 'longitude': 77.6}})
        p, preview = to_cloud_payload({'photo': [{'file_id': 's'}, {'file_id': 'big'}], 'caption': 'look'})
        self.assertEqual((p['type'], p['image']['id'], p['text']['body'], preview), ('image', 'big', 'look', '[photo] look'))
        p, _ = to_cloud_payload({'document': {'file_id': 'd1', 'file_name': 'cv.pdf'}})
        self.assertEqual((p['type'], p['document']['filename']), ('document', 'cv.pdf'))

    def test_unsupported_kinds(self):
        self.assertEqual(to_cloud_payload({'sticker': {'file_id': 'x'}}), (None, ''))


# ─────────────────────────────────────────────────────────────────────────────
# 4. Flows on Telegram
# ─────────────────────────────────────────────────────────────────────────────
def sales_flow():
    nodes = [
        node('start', 'start'),
        node('pick', 'message_buttons', body='How can we help?',
             buttons=[{'id': 'SALES', 'title': 'Sales'}, {'id': 'HELP', 'title': 'Support'}]),
        node('ask', 'ask_question', question='Your name?', store_var='name'),
        node('lead', 'capture_lead'),
        node('thanks', 'message_text', text='Thanks {{name}}, we will call you.'),
        node('help', 'message_text', text='Support is on its way.'),
        node('end', 'end_conversation'),
    ]
    edges = [edge('start', 'pick'), edge('pick', 'ask', 'SALES'), edge('pick', 'help', 'HELP'),
             edge('ask', 'lead'), edge('lead', 'thanks'), edge('thanks', 'end')]
    return nodes, edges


class FlowTests(TelegramTestCase):
    def test_full_flow_keyword_buttons_ask_lead(self):
        publish(self.client_obj, *sales_flow())
        self.assertEqual(self.run_update(tg_text('hi')), 'handled')
        first = self.fake.sent('sendMessage')[-1]
        self.assertEqual(first['text'], 'How can we help?')
        keyboard = first['reply_markup']

        self.assertEqual(self.run_update(tg_tap('b:SALES', keyboard)), 'handled')
        self.assertEqual(self.fake.texts()[-1], 'Your name?')
        self.assertTrue(self.fake.sent('answerCallbackQuery'))
        self.assertTrue(self.fake.sent('editMessageReplyMarkup'))          # buttons removed

        self.assertEqual(self.run_update(tg_text('Asha Rao')), 'handled')
        self.assertEqual(self.fake.texts()[-1], 'Thanks Asha Rao, we will call you.')
        lead = Lead.objects.get(client=self.client_obj)
        self.assertEqual((lead.name, lead.phone, lead.source_channel), ('Asha Rao', '', 'telegram'))

        contact = self.contact()
        self.assertEqual((contact.channel, contact.external_id, contact.username), ('telegram', '5001', 'asha'))
        conv = Conversation.objects.get(client=self.client_obj, platform='telegram', platform_thread_id='5001')
        self.assertEqual(conv.unread_count, 0)                                # the bot handled everything
        directions = list(conv.messages.order_by('id').values_list('direction', flat=True))
        self.assertEqual(directions, ['inbound', 'outbound', 'inbound', 'outbound', 'inbound', 'outbound'])

    def test_long_button_id_is_matched_by_title(self):
        long_id = 'OPTION_' + 'Z' * 80
        nodes = [node('start', 'start'),
                 node('pick', 'message_buttons', body='Pick', buttons=[{'id': long_id, 'title': 'Long one'}]),
                 node('ok', 'message_text', text='Got it')]
        publish(self.client_obj, nodes, [edge('start', 'pick'), edge('pick', 'ok', long_id)])
        self.run_update(tg_text('hi'))
        keyboard = self.fake.sent('sendMessage')[-1]['reply_markup']
        data = keyboard['inline_keyboard'][0][0]['callback_data']
        self.assertEqual(data, callback_data('b', long_id))
        self.run_update(tg_tap(data, keyboard))
        self.assertEqual(self.fake.texts()[-1], 'Got it')

    def test_unhandled_message_goes_to_the_inbox_as_unread(self):
        with patch('social_stats.inbox_tasks._emit_message_received_event') as emit, \
                self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.run_update(tg_text('is anyone there?')), 'unread')
        conv = Conversation.objects.get(client=self.client_obj, platform='telegram')
        self.assertEqual((conv.unread_count, conv.type, conv.contact_handle), (1, 'dm', '@asha'))
        self.assertEqual(conv.messages.get().content, 'is anyone there?')
        emit.assert_called_once()
        self.assertEqual(emit.call_args.args[2], 'telegram')

    def test_stop_and_start(self):
        publish(self.client_obj, *sales_flow())
        self.run_update(tg_text('hi'))
        self.assertEqual(self.run_update(tg_text('/stop')), 'opted_out')
        contact = self.contact()
        self.assertEqual(contact.opt_in_status, 'opted_out')
        self.assertIn('/start', self.fake.texts()[-1])
        self.assertFalse(BotConversation.objects.filter(contact=contact, status='active').exists())

        sent_before = len(self.fake.sent('sendMessage'))
        self.assertEqual(self.run_update(tg_text('hi')), 'unread:opted_out')
        self.assertEqual(len(self.fake.sent('sendMessage')), sent_before)       # bot stays quiet

        self.run_update(tg_text('/start'))
        contact.refresh_from_db()
        self.assertEqual(contact.opt_in_status, 'opted_in')
        self.assertEqual(self.run_update(tg_text('hi')), 'handled')

    def test_deep_link_referral_starts_the_flow(self):
        nodes = [node('start', 'start'), node('m', 'message_text', text='Welcome, promo friend')]
        publish(self.client_obj, nodes, [edge('start', 'm')], trigger_type='referral_link',
                trigger_config={'referral_codes': ['promo_7']})
        self.assertEqual(self.run_update(tg_text('/start promo_7')), 'handled')
        self.assertEqual(self.fake.texts()[-1], 'Welcome, promo friend')
        conv = BotConversation.objects.get(contact=self.contact())
        self.assertEqual((conv.triggered_via, conv.trigger_metadata.get('referral_code')), ('referral_link', 'promo_7'))

    def test_group_chats_are_ignored(self):
        publish(self.client_obj, *sales_flow())
        self.assertEqual(self.run_update(tg_text('hi', chat_id=-100123, chat_type='supergroup')), 'ignored:not_private')
        self.assertFalse(WhatsAppContact.objects.filter(channel='telegram').exists())
        self.assertFalse(self.fake.sent('sendMessage'))

    def test_channel_limits(self):
        nodes = [node('start', 'start'), node('m', 'message_text', text='WhatsApp only')]
        publish(self.client_obj, nodes, [edge('start', 'm')], name='wa',
                trigger_config={'keywords': ['hi'], 'match_type': 'exact', 'channels': ['whatsapp']})
        self.assertEqual(self.run_update(tg_text('hi')), 'unread')
        self.assertFalse(self.fake.sent('sendMessage'))

        nodes = [node('start', 'start'), node('m', 'message_text', text='Telegram only')]
        publish(self.client_obj, nodes, [edge('start', 'm')], name='tg',
                trigger_config={'keywords': ['hey'], 'match_type': 'exact', 'channels': ['telegram']})
        wa = WhatsAppContact.objects.create(client=self.client_obj, phone='919800000001',
                                            last_inbound_at=timezone.now())
        pinbot = FakePinbot()
        self.assertFalse(process_incoming_message(self.client_obj.id, wa.id,
                                                  {'type': 'text', 'text': {'body': 'hey'}}, pinbot=pinbot))
        self.assertEqual(pinbot.sent, [])
        self.assertTrue(process_incoming_message(self.client_obj.id, wa.id,
                                                 {'type': 'text', 'text': {'body': 'hi'}}, pinbot=pinbot))
        self.assertEqual(pinbot.texts(), ['WhatsApp only'])
        self.assertEqual(self.run_update(tg_text('hey')), 'handled')
        self.assertEqual(self.fake.texts()[-1], 'Telegram only')

    def test_no_24h_window_on_telegram(self):
        contact = WhatsAppContact.objects.create(client=self.client_obj, phone='tg:9', channel='telegram',
                                                 external_id='9', last_inbound_at=None)
        self.assertTrue(in_service_window(contact))
        self.assertTrue(contact.within_24h_window)
        self.assertEqual(contact.real_phone, '')
        wa = WhatsAppContact.objects.create(client=self.client_obj, phone='919800000002')
        self.assertFalse(in_service_window(wa))
        self.assertEqual(wa.real_phone, '919800000002')

    def test_executor_without_a_sender_picks_the_contacts_channel(self):
        flow = publish(self.client_obj, *sales_flow())
        tg = WhatsAppContact.objects.create(client=self.client_obj, phone='tg:9', channel='telegram', external_id='9')
        conv = BotConversation.objects.create(client=self.client_obj, flow=flow, contact=tg, current_node_id='start')
        sender = BotExecutor(conv).pinbot
        self.assertIsInstance(sender, TelegramBotSender)
        self.assertEqual(sender.bot, self.bot)

        account = WhatsAppAccount(client=self.client_obj, provider='pinbot', waba_id='W', phone_number_id='P')
        account.api_key = 'k'
        account.save()
        wa = WhatsAppContact.objects.create(client=self.client_obj, phone='919800000003')
        conv2 = BotConversation.objects.create(client=self.client_obj, flow=flow, contact=wa, current_node_id='start')
        self.assertNotIsInstance(BotExecutor(conv2).pinbot, TelegramBotSender)


# ─────────────────────────────────────────────────────────────────────────────
# 5. Webhook
# ─────────────────────────────────────────────────────────────────────────────
@patch('social_stats.telegram_tasks.process_telegram_update.delay')
class WebhookTests(TestCase):
    def setUp(self):
        self.client_obj = make_client()
        self.bot = make_bot(self.client_obj)
        self.url = f'/api/telegram/webhook/{self.bot.webhook_key}/'
        self.api = APIClient()

    def _post(self, body, secret=None, url=None):
        headers = {} if secret is None else {'HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN': secret}
        return self.api.post(url or self.url, json.dumps(body), content_type='application/json', **headers)

    def test_valid_update_is_logged_and_queued(self, delay):
        res = self._post(tg_text('hi'), self.bot.webhook_secret)
        self.assertEqual(res.status_code, 200)
        log = TelegramUpdateLog.objects.get()
        delay.assert_called_once_with(log.id)

    def test_wrong_or_missing_secret_is_403(self, delay):
        self.assertEqual(self._post(tg_text('hi')).status_code, 403)
        self.assertEqual(self._post(tg_text('hi'), 'nope').status_code, 403)
        other = make_bot(make_client('other'), token=OTHER_TOKEN, bot_id=888, username='other_bot')
        self.assertEqual(self._post(tg_text('hi'), other.webhook_secret).status_code, 403)
        delay.assert_not_called()
        self.assertFalse(TelegramUpdateLog.objects.exists())

    def test_unknown_or_inactive_bot_is_404(self, delay):
        self.assertEqual(self._post(tg_text('hi'), self.bot.webhook_secret,
                                    url='/api/telegram/webhook/nope/').status_code, 404)
        TelegramBot.objects.filter(pk=self.bot.pk).update(is_active=False)
        self.assertEqual(self._post(tg_text('hi'), self.bot.webhook_secret).status_code, 404)
        delay.assert_not_called()

    def test_redelivered_update_is_ignored(self, delay):
        update = tg_text('hi')
        self.assertEqual(self._post(update, self.bot.webhook_secret).status_code, 200)
        res = self._post(update, self.bot.webhook_secret)
        self.assertEqual((res.status_code, res.data.get('duplicate')), (200, True))
        self.assertEqual(TelegramUpdateLog.objects.count(), 1)
        delay.assert_called_once()

    def test_update_without_id_is_400(self, delay):
        self.assertEqual(self._post({'message': {}}, self.bot.webhook_secret).status_code, 400)

    def test_get_is_not_allowed(self, delay):
        self.assertEqual(self.api.get(self.url).status_code, 405)


class UpdateTaskTests(TelegramTestCase):
    def test_task_processes_once_and_records_errors(self):
        log = TelegramUpdateLog.objects.create(bot=self.bot, update_id=1, payload=tg_text('hello'))
        process_telegram_update(log.id)
        log.refresh_from_db()
        self.assertTrue(log.processed)
        self.assertEqual(Message.objects.filter(conversation__platform='telegram').count(), 1)
        process_telegram_update(log.id)                                       # already processed
        self.assertEqual(Message.objects.filter(conversation__platform='telegram').count(), 1)

        log2 = TelegramUpdateLog.objects.create(bot=self.bot, update_id=2, payload=tg_text('x'))
        with patch('social_stats.telegram_tasks.handle_update', side_effect=RuntimeError('boom')):
            process_telegram_update(log2.id)
        log2.refresh_from_db()
        self.assertFalse(log2.processed)
        self.assertIn('boom', log2.error)


# ─────────────────────────────────────────────────────────────────────────────
# 6. Connect / test / refresh / disconnect
# ─────────────────────────────────────────────────────────────────────────────
class BotApiTests(TestCase):
    URL = '/api/telegram/bot/'

    def setUp(self):
        self.client_obj = make_client()
        self.api = api_for(make_user(self.client_obj))
        self.fake = FakeTelegramAPI()
        p = api_patch(self.fake)
        p.start()
        self.addCleanup(p.stop)

    @override_settings(BACKEND_PUBLIC_URL=PUBLIC)
    def test_connect_registers_the_webhook(self):
        res = self.api.post(self.URL, {'token': TOKEN}, format='json')
        self.assertEqual(res.status_code, 201, res.data)
        bot = TelegramBot.objects.get(client=self.client_obj)
        self.assertEqual((bot.token, bot.bot_id, bot.bot_username), (TOKEN, 777, 'acme_bot'))
        self.assertIsNotNone(bot.webhook_set_at)
        hook = self.fake.sent('setWebhook')[0]
        self.assertEqual(hook['url'], f'{PUBLIC}/api/telegram/webhook/{bot.webhook_key}/')
        self.assertEqual(hook['secret_token'], bot.webhook_secret)
        data = res.data['bot']
        self.assertEqual((data['bot_username'], data['link']), ('acme_bot', 'https://t.me/acme_bot'))

    @override_settings(BACKEND_PUBLIC_URL=PUBLIC)
    def test_responses_never_contain_the_token_or_secret(self):
        self.api.post(self.URL, {'token': TOKEN}, format='json')
        bot = TelegramBot.objects.get()
        for res in (self.api.get(self.URL), self.api.post(f'{self.URL}test/'),
                    self.api.post(f'{self.URL}refresh_webhook/')):
            body = json.dumps(res.data, default=str)
            self.assertNotIn(TOKEN, body)
            self.assertNotIn(TOKEN.split(':')[1], body)
            self.assertNotIn(bot.webhook_secret, body)

    @override_settings(BACKEND_PUBLIC_URL='http://localhost:8000')
    def test_without_https_the_bot_is_saved_with_a_readable_error(self):
        res = self.api.post(self.URL, {'token': TOKEN}, format='json')
        self.assertEqual(res.status_code, 201)
        self.assertIn('BACKEND_PUBLIC_URL', res.data['bot']['last_error'])
        self.assertIsNone(res.data['bot']['webhook_set_at'])
        self.assertFalse(self.fake.sent('setWebhook'))

    def test_bad_tokens(self):
        res = self.api.post(self.URL, {'token': 'not-a-token'}, format='json')
        self.assertEqual(res.status_code, 400)
        self.assertFalse(self.fake.calls)
        self.fake.fail('getMe', 401, 'Unauthorized')
        res = self.api.post(self.URL, {'token': TOKEN}, format='json')
        self.assertEqual(res.status_code, 400)
        self.assertIn('rejected', str(res.data['token']))
        self.assertFalse(TelegramBot.objects.exists())

    @override_settings(BACKEND_PUBLIC_URL=PUBLIC)
    def test_a_bot_serves_only_one_workspace(self):
        make_bot(make_client('other'), token=TOKEN, bot_id=777)
        res = self.api.post(self.URL, {'token': TOKEN}, format='json')
        self.assertEqual(res.status_code, 409)
        self.assertFalse(TelegramBot.objects.filter(client=self.client_obj).exists())

    @override_settings(BACKEND_PUBLIC_URL=PUBLIC)
    def test_test_refresh_and_disconnect(self):
        self.api.post(self.URL, {'token': TOKEN}, format='json')
        res = self.api.post(f'{self.URL}test/')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['bot']['username'], 'acme_bot')
        self.assertTrue(res.data['webhook']['registered'])

        res = self.api.post(f'{self.URL}refresh_webhook/')
        self.assertEqual((res.status_code, res.data['ok']), (200, True))
        self.assertEqual(len(self.fake.sent('setWebhook')), 2)

        self.fake.fail('getMe', 401, 'Unauthorized')
        res = self.api.post(f'{self.URL}test/')
        self.assertEqual((res.status_code, res.data['ok']), (400, False))

        res = self.api.delete(self.URL)
        self.assertEqual(res.status_code, 204)
        self.assertTrue(self.fake.sent('deleteWebhook'))
        self.assertFalse(TelegramBot.objects.exists())
        self.assertEqual(self.api.get(self.URL).data, {'connected': False, 'bot': None})

    @override_settings(BACKEND_PUBLIC_URL=PUBLIC)
    def test_replacing_the_bot_rotates_the_webhook_credentials(self):
        self.api.post(self.URL, {'token': TOKEN}, format='json')
        bot = TelegramBot.objects.get()
        key, secret = bot.webhook_key, bot.webhook_secret
        self.fake.me = {'id': 999, 'is_bot': True, 'username': 'new_bot', 'first_name': 'New'}
        res = self.api.post(self.URL, {'token': OTHER_TOKEN}, format='json')
        self.assertEqual(res.status_code, 200)
        bot.refresh_from_db()
        self.assertEqual((bot.bot_id, bot.bot_username, bot.token), (999, 'new_bot', OTHER_TOKEN))
        self.assertNotEqual((bot.webhook_key, bot.webhook_secret), (key, secret))
        self.assertTrue(self.fake.sent('deleteWebhook'))

    def test_tenant_isolation(self):
        mine = make_bot(self.client_obj)
        other_api = api_for(make_user(make_client('other')))
        self.assertEqual(other_api.get(self.URL).data, {'connected': False, 'bot': None})
        self.assertEqual(other_api.post(f'{self.URL}test/').status_code, 404)
        self.assertEqual(other_api.delete(self.URL).status_code, 204)
        self.assertTrue(TelegramBot.objects.filter(pk=mine.pk).exists())

    def test_requires_login(self):
        self.assertIn(APIClient().get(self.URL).status_code, (401, 403))


# ─────────────────────────────────────────────────────────────────────────────
# 7. Inbox reply and keeping Telegram out of WhatsApp
# ─────────────────────────────────────────────────────────────────────────────
class InboxReplyTests(TelegramTestCase):
    def setUp(self):
        super().setUp()
        self.api = api_for(make_user(self.client_obj))
        self.run_update(tg_text('need help'))
        self.conv = Conversation.objects.get(client=self.client_obj, platform='telegram')

    def test_reply_goes_through_the_bot(self):
        res = self.api.post(f'/api/inbox/conversations/{self.conv.id}/reply/', {'text': 'On it!'}, format='json')
        self.assertEqual(res.status_code, 201, res.data)
        sent = self.fake.sent('sendMessage')[-1]
        self.assertEqual((sent['chat_id'], sent['text']), ('5001', 'On it!'))
        self.assertEqual(self.conv.messages.filter(direction='outbound').get().content, 'On it!')

    def test_no_reply_to_an_opted_out_contact(self):
        self.run_update(tg_text('/stop'))
        sends = len(self.fake.sent('sendMessage'))
        res = self.api.post(f'/api/inbox/conversations/{self.conv.id}/reply/', {'text': 'x'}, format='json')
        self.assertEqual(res.status_code, 403)
        self.assertEqual(len(self.fake.sent('sendMessage')), sends)

    def test_blocked_bot_is_reported(self):
        self.fake.fail('sendMessage', 403, 'Forbidden: bot was blocked by the user')
        res = self.api.post(f'/api/inbox/conversations/{self.conv.id}/reply/', {'text': 'x'}, format='json')
        self.assertEqual((res.status_code, res.data['code']), (400, 'blocked'))

    def test_other_workspaces_cannot_reply(self):
        other = api_for(make_user(make_client('other')))
        res = other.post(f'/api/inbox/conversations/{self.conv.id}/reply/', {'text': 'x'}, format='json')
        self.assertEqual(res.status_code, 404)


class WhatsAppExclusionTests(TelegramTestCase):
    def setUp(self):
        super().setUp()
        self.api = api_for(make_user(self.client_obj))
        self.run_update(tg_text('hello'))
        self.tg = self.contact()
        self.wa = WhatsAppContact.objects.create(client=self.client_obj, phone='919800000001',
                                                 opt_in_status='opted_in', last_inbound_at=timezone.now())
        self.lst = WhatsAppContactList.objects.create(client=self.client_obj, name='L')

    def test_contacts_list(self):
        ids = lambda res: [c['id'] for c in (res.data.get('results', res.data))]  # noqa: E731
        self.assertEqual(ids(self.api.get('/api/whatsapp/contacts/')), [self.wa.id])
        self.assertEqual(ids(self.api.get('/api/whatsapp/contacts/', {'channel': 'telegram'})), [self.tg.id])
        self.assertEqual(sorted(ids(self.api.get('/api/whatsapp/contacts/', {'channel': 'all'}))),
                         sorted([self.wa.id, self.tg.id]))

    def test_lists_and_campaigns(self):
        res = self.api.post(f'/api/whatsapp/lists/{self.lst.id}/add_contacts/',
                            {'ids': [self.wa.id, self.tg.id]}, format='json')
        self.assertEqual(res.data['added'], 1)
        res = self.api.post('/api/whatsapp/lists/', {'name': 'x', 'contacts': [self.tg.id]}, format='json')
        self.assertEqual(res.status_code, 400)

        self.lst.contacts.add(self.tg)            # even if one slipped in, campaigns skip it
        tpl = WhatsAppTemplate.objects.create(client=self.client_obj, name='t', category='MARKETING',
                                              language='en', body='hi', status='approved')
        camp = WhatsAppCampaign.objects.create(client=self.client_obj, name='c', template=tpl, contact_list=self.lst)
        from social_stats import whatsapp_tasks
        with patch.object(whatsapp_tasks.send_whatsapp_message, 'apply_async'):
            whatsapp_tasks.run_whatsapp_campaign(camp.id)
        camp.refresh_from_db()
        self.assertEqual(camp.total_count, 1)

    def test_whatsapp_inbox_thread_and_send(self):
        res = self.api.get('/api/whatsapp/inbox/')
        self.assertNotIn(self.tg.id, [r['contact']['id'] for r in res.data['results']])
        self.assertEqual(self.api.get('/api/whatsapp/inbox/thread/', {'contact_id': self.tg.id}).status_code, 404)
        res = self.api.post('/api/whatsapp/send/', {'contact_id': self.tg.id, 'type': 'text',
                                                    'payload': {'body': 'x'}}, format='json')
        self.assertEqual(res.status_code, 404)


class LoggingTests(TelegramTestCase):
    def test_processing_logs_never_contain_the_token(self):
        publish(self.client_obj, *sales_flow())
        self.fake.fail('editMessageReplyMarkup', 400, f'message is not modified bot{TOKEN}')
        with self.assertLogs('social_stats', level=logging.DEBUG) as logs:
            self.run_update(tg_text('hi'))
            keyboard = self.fake.sent('sendMessage')[-1]['reply_markup']
            self.run_update(tg_tap('b:SALES', keyboard))
        self.assertNotIn(TOKEN, '\n'.join(logs.output))
