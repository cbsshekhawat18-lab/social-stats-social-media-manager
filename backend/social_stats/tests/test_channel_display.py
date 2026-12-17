# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Telegram shows up everywhere a channel is shown: serializers expose
contact_channel / contact_username / a safe contact_display (never the
internal "tg:<id>"), and lists can be filtered by channel.
"""
import json
import uuid

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

from social_stats.bot_views import snapshot_flow
from social_stats.models import (
    BotConversation, BotFlow, Client, Conversation, Lead, UserProfile, WhatsAppContact,
)


class ChannelDisplayTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client_obj = Client.objects.create(name='C', company='C', email=f'c-{uuid.uuid4().hex[:6]}@x.test')
        user = User.objects.create_user(username=f'u-{uuid.uuid4().hex[:10]}', password='x')
        UserProfile.objects.create(user=user, role='client', client=self.client_obj)
        self.api = APIClient()
        self.api.force_authenticate(user=user)

        self.wa = WhatsAppContact.objects.create(client=self.client_obj, phone='919800000001', name='Asha')
        self.tg_named = WhatsAppContact.objects.create(client=self.client_obj, phone='tg:101', channel='telegram',
                                                       external_id='101', name='Ravi')
        self.tg_user = WhatsAppContact.objects.create(client=self.client_obj, phone='tg:102', channel='telegram',
                                                      external_id='102', username='meera')
        self.tg_anon = WhatsAppContact.objects.create(client=self.client_obj, phone='tg:103', channel='telegram',
                                                      external_id='103')
        self.flow = BotFlow.objects.create(client=self.client_obj, name='F', nodes=[{'id': 's', 'type': 'start'}],
                                           edges=[], starting_node_id='s', trigger_type='keyword')
        snapshot_flow(self.flow)
        for c in (self.wa, self.tg_named, self.tg_user, self.tg_anon):
            BotConversation.objects.create(client=self.client_obj, flow=self.flow, contact=c,
                                           triggered_via='keyword', status='handed_off', lead_captured=True)
            Lead.objects.create(client=self.client_obj, contact=c, source_channel=c.channel,
                                phone=c.real_phone)

    def assert_no_tg(self, payload):
        for key in ('contact_display', 'display_name', 'contact_name'):
            for value in _values(payload, key):
                self.assertFalse(str(value).startswith('tg:'), f'{key}={value!r}')

    def test_safe_display_order(self):
        self.assertEqual([c.safe_display for c in (self.wa, self.tg_named, self.tg_user, self.tg_anon)],
                         ['Asha', 'Ravi', '@meera', 'Telegram user'])

    def test_conversations(self):
        r = self.api.get('/api/bot-conversations/')
        rows = r.data['results'] if isinstance(r.data, dict) else r.data
        self.assert_no_tg(rows)
        by_contact = {row['contact']: row for row in rows}
        self.assertEqual(by_contact[self.tg_anon.id]['contact_display'], 'Telegram user')
        self.assertEqual(by_contact[self.tg_user.id]['contact_username'], 'meera')
        self.assertEqual(by_contact[self.wa.id]['contact_channel'], 'whatsapp')

        r = self.api.get('/api/bot-conversations/?channel=telegram')
        rows = r.data['results'] if isinstance(r.data, dict) else r.data
        self.assertEqual({row['contact_channel'] for row in rows}, {'telegram'})
        self.assertEqual(len(rows), 3)

    def test_handoff_queue(self):
        r = self.api.get('/api/bot-conversations/handoff-queue/?include_unassigned=1&channel=whatsapp')
        self.assertEqual([row['contact_display'] for row in r.data['results']], ['Asha'])
        r = self.api.get('/api/bot-conversations/handoff-queue/?include_unassigned=1')
        self.assert_no_tg(r.data['results'])

    def test_leads(self):
        r = self.api.get('/api/leads/')
        rows = r.data['results'] if isinstance(r.data, dict) else r.data
        self.assert_no_tg(rows)
        r = self.api.get('/api/leads/?channel=telegram')
        rows = r.data['results'] if isinstance(r.data, dict) else r.data
        self.assertEqual({row['source_channel'] for row in rows}, {'telegram'})
        lead = Lead.objects.get(contact=self.tg_anon)
        r = self.api.get(f'/api/leads/{lead.id}/')
        self.assertEqual(r.data['contact_display'], 'Telegram user')

    def test_contacts(self):
        r = self.api.get('/api/whatsapp/contacts/?channel=telegram')
        rows = r.data['results'] if isinstance(r.data, dict) else r.data
        self.assertEqual(sorted(row['display_name'] for row in rows), ['@meera', 'Ravi', 'Telegram user'])

    def test_inbox_threads(self):
        Conversation.objects.create(client=self.client_obj, platform='telegram', platform_thread_id='103',
                                    type='dm', contact_name='', contact_handle='103')
        Conversation.objects.create(client=self.client_obj, platform='telegram', platform_thread_id='102',
                                    type='dm', contact_name='@meera', contact_handle='@meera')
        r = self.api.get('/api/inbox/conversations/?platform=telegram')
        rows = r.data['results'] if isinstance(r.data, dict) else r.data
        self.assertEqual(sorted(row['contact_display'] for row in rows), ['@meera', 'Telegram user'])
        self.assertEqual({row['channel'] for row in rows}, {'telegram'})

    def test_flow_analytics_by_channel(self):
        r = self.api.get(f'/api/bot-flows/{self.flow.id}/analytics/')
        self.assertEqual(r.data['by_channel']['telegram']['started'], 3)
        self.assertEqual(r.data['by_channel']['whatsapp']['started'], 1)
        r = self.api.get(f'/api/bot-flows/{self.flow.id}/analytics/?channel=telegram')
        self.assertEqual(r.data['totals']['started'], 3)
        self.assertEqual(r.data['channel'], 'telegram')


def _values(payload, key):
    """Every value stored under `key` anywhere in a JSON-able payload."""
    out = []

    def walk(x):
        if isinstance(x, dict):
            for k, v in x.items():
                if k == key:
                    out.append(v)
                walk(v)
        elif isinstance(x, list):
            for v in x:
                walk(v)
    walk(json.loads(json.dumps(payload, default=str)))
    return out


class FlowTestRunChannelTests(TestCase):
    """POST /bot-flows/<id>/test/ can run a flow as Telegram, against a
    Telegram contact of the same workspace only."""

    def setUp(self):
        cache.clear()
        self.client_obj = Client.objects.create(name='T', company='T', email=f't-{uuid.uuid4().hex[:6]}@x.test')
        user = User.objects.create_user(username=f'u-{uuid.uuid4().hex[:10]}', password='x')
        UserProfile.objects.create(user=user, role='client', client=self.client_obj)
        self.api = APIClient()
        self.api.force_authenticate(user=user)
        self.flow = BotFlow.objects.create(client=self.client_obj, name='F', nodes=[{'id': 's', 'type': 'start'}],
                                           edges=[], starting_node_id='s', trigger_type='keyword')
        self.tg = WhatsAppContact.objects.create(client=self.client_obj, phone='tg:7', channel='telegram',
                                                 external_id='7', username='tester')
        other = Client.objects.create(name='O', company='O', email=f'o-{uuid.uuid4().hex[:6]}@x.test')
        self.foreign = WhatsAppContact.objects.create(client=other, phone='tg:8', channel='telegram', external_id='8')

    def url(self):
        return f'/api/bot-flows/{self.flow.id}/test/'

    def test_runs_against_a_telegram_contact(self):
        r = self.api.post(self.url(), {'channel': 'telegram', 'contact_id': self.tg.id}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        conv = BotConversation.objects.get(pk=r.data['conversation_id'])
        self.assertEqual(conv.contact_id, self.tg.id)

    def test_rejects_other_workspaces_and_whatsapp_contacts(self):
        wa = WhatsAppContact.objects.create(client=self.client_obj, phone='919800000009')
        for cid in (self.foreign.id, wa.id, 'nope', None):
            r = self.api.post(self.url(), {'channel': 'telegram', 'contact_id': cid}, format='json')
            self.assertEqual(r.status_code, 400, cid)
        self.assertFalse(BotConversation.objects.filter(contact=self.foreign).exists())

    def test_bad_channel_and_whatsapp_default(self):
        self.assertEqual(self.api.post(self.url(), {'channel': 'sms', 'phone': '1'}, format='json').status_code, 400)
        self.assertEqual(self.api.post(self.url(), {}, format='json').status_code, 400)


class FlowRunsOnTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client_obj = Client.objects.create(name='R', company='R', email=f'r-{uuid.uuid4().hex[:6]}@x.test')
        user = User.objects.create_user(username=f'u-{uuid.uuid4().hex[:10]}', password='x')
        UserProfile.objects.create(user=user, role='client', client=self.client_obj)
        self.api = APIClient()
        self.api.force_authenticate(user=user)

    def make(self, name, trigger_type, config):
        return BotFlow.objects.create(client=self.client_obj, name=name, nodes=[{'id': 's', 'type': 'start'}],
                                      edges=[], starting_node_id='s', trigger_type=trigger_type,
                                      trigger_config=config)

    def test_channels_in_flow_list(self):
        self.make('all', 'keyword', {'keywords': ['hi']})
        self.make('tg', 'keyword', {'keywords': ['hi'], 'channels': ['telegram']})
        self.make('ad', 'ctwa_ad', {'channels': ['telegram', 'whatsapp']})
        r = self.api.get('/api/bot-flows/')
        rows = r.data['results'] if isinstance(r.data, dict) else r.data
        by_name = {row['name']: row['channels'] for row in rows}
        self.assertEqual(by_name, {'all': ['whatsapp', 'telegram'], 'tg': ['telegram'], 'ad': ['whatsapp']})
