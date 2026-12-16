# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Regression tests for bugs found in the December 2026 review:

  • composer preflight ignored media_urls (image post with no media passed)
  • AI endpoints showed raw exception text to users
  • POST /alerts/ accepted any workspace's client id
  • TenantScopedMixin: an update could move a row to another workspace, and
    a row could point at another workspace's objects (campaign → list, list →
    contacts, …)
  • WhatsApp: list add/remove counts, add_to_list across workspaces, retrying
    a cancelled campaign, unread badge never cleared, raw error on
    test_connection
"""
import json
import uuid
from unittest.mock import MagicMock, patch

from django.contrib.auth.models import User
from django.core.files.base import ContentFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from social_stats.models import (
    Alert, Client, MediaAsset, UserProfile, WhatsAppAccount, WhatsAppCampaign, WhatsAppContact,
    WhatsAppContactList, WhatsAppMessage, WhatsAppTemplate,
)
from social_stats.tests.utils import TempMediaRootMixin

LEAK = 'boom https://internal.example/v1?apikey=SECRET-123'


def make_client(label='acme'):
    return Client.objects.create(name=label, company=label.title(),
                                 email=f'{label}-{uuid.uuid4().hex[:8]}@x.test')


def make_user(client_obj=None, role='client'):
    user = User.objects.create_user(username=f'u-{uuid.uuid4().hex[:12]}', password='x')
    UserProfile.objects.create(user=user, role=role, client=client_obj if role == 'client' else None)
    return user


def api_for(user):
    api = APIClient()
    api.force_authenticate(user=user)
    return api


def make_asset(client_obj):
    asset = MediaAsset(client=client_obj, mime_type='image/jpeg', file_size=2048, width=1080, height=1080)
    asset.file.save('pic.jpg', ContentFile(b'\xff\xd8\xff' + b'\x00' * 2045), save=False)
    asset.save()
    return asset


# ─────────────────────────────────────────────────────────────────────────────
# Composer preflight
# ─────────────────────────────────────────────────────────────────────────────
class PreflightMediaTests(TempMediaRootMixin, TestCase):
    URL = '/api/composer/preflight/'

    def setUp(self):
        self.client_obj = make_client()
        self.api = api_for(make_user(self.client_obj))

    def _errors(self, **body):
        body.setdefault('content', 'Hello')
        body.setdefault('target_platforms', ['facebook'])
        res = self.api.post(self.URL, body, format='json')
        self.assertEqual(res.status_code, 200, res.data)
        return res.data, res.data['platforms']['facebook']['errors']

    def _media_errors(self, **body):
        data, errors = self._errors(**body)
        return data, [e for e in errors if 'credential' not in e]

    def test_image_post_without_media_is_blocked(self):
        data, errors = self._media_errors(media_type='image')
        self.assertFalse(data['ok'])
        self.assertIn('A image post needs an image or video attached', errors)

    def test_text_post_needs_no_media(self):
        _, errors = self._media_errors(media_type='text')
        self.assertEqual(errors, [])

    def test_own_asset_and_public_url_count_as_media(self):
        asset = make_asset(self.client_obj)
        _, errors = self._media_errors(media_type='image', media_urls=[f'asset:{asset.id}'])
        self.assertFalse([e for e in errors if 'Media' in e or 'needs' in e], errors)
        _, errors = self._media_errors(media_type='image', media_urls=['https://cdn.example.com/a.jpg'])
        self.assertEqual(errors, [])

    def test_another_workspaces_asset_is_not_found(self):
        other = make_asset(make_client('other'))
        _, errors = self._media_errors(media_type='image', media_urls=[f'asset:{other.id}'])
        self.assertIn(f"Media 'asset:{other.id}' was not found in this workspace", errors)
        self.assertIn('A image post needs an image or video attached', errors)

    def test_unusable_entries_are_reported(self):
        _, errors = self._media_errors(media_type='image', media_urls=['file:///etc/passwd', 'asset:abc'])
        self.assertIn("Media 'file:///etc/passwd' is not a URL or an uploaded file", errors)
        self.assertIn("Media 'asset:abc' was not found in this workspace", errors)

    def test_carousel_needs_two_items(self):
        _, errors = self._media_errors(media_type='carousel', media_urls=['https://cdn.example.com/a.jpg'])
        self.assertIn('A carousel needs at least 2 images or videos (has 1)', errors)

    def test_platform_override_media_is_what_gets_checked(self):
        _, errors = self._media_errors(
            media_type='image', media_urls=['https://cdn.example.com/a.jpg'],
            platform_overrides={'facebook': {'media_urls': []}})
        self.assertIn('A image post needs an image or video attached', errors)


# ─────────────────────────────────────────────────────────────────────────────
# AI errors shown to users
# ─────────────────────────────────────────────────────────────────────────────
class AIErrorTextTests(TestCase):
    def setUp(self):
        self.client_obj = make_client()
        self.api = api_for(make_user(self.client_obj))

    @override_settings(ANTHROPIC_API_KEY='sk-test')
    def test_chat_failure_does_not_show_the_exception(self):
        sdk = MagicMock()
        sdk.return_value.messages.create.side_effect = RuntimeError(LEAK)
        with patch('social_stats.ai.chat_views._anthropic_or_none', return_value=(sdk, None)):
            res = self.api.post('/api/ai/v2/chat/', {'message': 'hi'}, format='json')
        self.assertEqual(res.status_code, 503)
        self.assertNotIn('SECRET', json.dumps(res.data))
        self.assertNotIn('internal.example', json.dumps(res.data))

    def test_persona_builder_failure_does_not_show_the_exception(self):
        ai = MagicMock()
        ai.return_value.complete.side_effect = RuntimeError(LEAK)
        with patch('social_stats.bot_ai_views.AIClient', ai):
            res = self.api.post('/api/ai/persona-builder/', {'business_name': 'Shop'}, format='json')
        self.assertEqual(res.status_code, 502)
        self.assertNotIn('SECRET', json.dumps(res.data))


# ─────────────────────────────────────────────────────────────────────────────
# Alerts
# ─────────────────────────────────────────────────────────────────────────────
class AlertCreateTenantTests(TestCase):
    def test_alert_can_only_be_created_in_an_own_workspace(self):
        mine, theirs = make_client('mine'), make_client('theirs')
        api = api_for(make_user(mine))
        body = {'platform': 'facebook', 'alert_type': 'reach_drop', 'message': 'x'}
        res = api.post('/api/alerts/', {**body, 'client': theirs.id}, format='json')
        self.assertEqual(res.status_code, 403)
        self.assertFalse(Alert.objects.filter(client=theirs).exists())
        res = api.post('/api/alerts/', {**body, 'client': mine.id}, format='json')
        self.assertEqual(res.status_code, 201, res.data)


# ─────────────────────────────────────────────────────────────────────────────
# TenantScopedMixin — related objects and moving rows
# ─────────────────────────────────────────────────────────────────────────────
class TenantRelatedObjectTests(TestCase):
    def setUp(self):
        self.mine, self.theirs = make_client('mine'), make_client('theirs')
        self.api = api_for(make_user(self.mine))
        self.their_list = WhatsAppContactList.objects.create(client=self.theirs, name='VIP')
        self.their_tpl = WhatsAppTemplate.objects.create(client=self.theirs, name='t', category='MARKETING',
                                                         language='en', body='hi', status='approved')
        self.my_list = WhatsAppContactList.objects.create(client=self.mine, name='Mine')
        self.my_tpl = WhatsAppTemplate.objects.create(client=self.mine, name='m', category='MARKETING',
                                                      language='en', body='hi', status='approved')

    def test_campaign_cannot_use_another_workspaces_list_or_template(self):
        for tpl, lst, field in ((self.my_tpl, self.their_list, 'contact_list'),
                                (self.their_tpl, self.my_list, 'template')):
            res = self.api.post('/api/whatsapp/campaigns/', {
                'client': self.mine.id, 'name': 'c', 'template': tpl.id, 'contact_list': lst.id,
            }, format='json')
            self.assertEqual(res.status_code, 400, res.data)
            self.assertIn(field, res.data)
        self.assertFalse(WhatsAppCampaign.objects.exists())
        res = self.api.post('/api/whatsapp/campaigns/', {
            'client': self.mine.id, 'name': 'c', 'template': self.my_tpl.id, 'contact_list': self.my_list.id,
        }, format='json')
        self.assertEqual(res.status_code, 201, res.data)

    def test_campaign_cannot_be_repointed_by_update(self):
        camp = WhatsAppCampaign.objects.create(client=self.mine, name='c', template=self.my_tpl,
                                               contact_list=self.my_list)
        res = self.api.patch(f'/api/whatsapp/campaigns/{camp.id}/', {'contact_list': self.their_list.id},
                             format='json')
        self.assertEqual(res.status_code, 400)
        camp.refresh_from_db()
        self.assertEqual(camp.contact_list_id, self.my_list.id)

    def test_list_cannot_hold_another_workspaces_contacts(self):
        theirs = WhatsAppContact.objects.create(client=self.theirs, phone='919800000009')
        res = self.api.post('/api/whatsapp/lists/', {'client': self.mine.id, 'name': 'x',
                                                     'contacts': [theirs.id]}, format='json')
        self.assertEqual(res.status_code, 400, res.data)
        self.assertIn('contacts', res.data)

    def test_update_does_not_move_a_row_to_another_workspace(self):
        res = self.api.patch(f'/api/whatsapp/lists/{self.my_list.id}/', {'client': self.theirs.id, 'name': 'y'},
                             format='json')
        self.assertEqual(res.status_code, 200, res.data)
        self.my_list.refresh_from_db()
        self.assertEqual((self.my_list.client_id, self.my_list.name), (self.mine.id, 'y'))


# ─────────────────────────────────────────────────────────────────────────────
# WhatsApp views
# ─────────────────────────────────────────────────────────────────────────────
class WhatsAppViewFixTests(TestCase):
    def setUp(self):
        self.mine, self.theirs = make_client('mine'), make_client('theirs')
        self.api = api_for(make_user(self.mine))
        self.lst = WhatsAppContactList.objects.create(client=self.mine, name='L')
        self.a = WhatsAppContact.objects.create(client=self.mine, phone='919800000001')
        self.b = WhatsAppContact.objects.create(client=self.mine, phone='919800000002')
        self.x = WhatsAppContact.objects.create(client=self.theirs, phone='919800000003')

    def test_add_contacts_counts_only_new_members(self):
        url = f'/api/whatsapp/lists/{self.lst.id}/add_contacts/'
        self.assertEqual(self.api.post(url, {'ids': [self.a.id]}, format='json').data['added'], 1)
        res = self.api.post(url, {'ids': [self.a.id, self.b.id, self.x.id]}, format='json')
        self.assertEqual(res.data['added'], 1)
        self.assertEqual(set(self.lst.contacts.values_list('id', flat=True)), {self.a.id, self.b.id})

    def test_remove_contacts_counts_what_was_removed(self):
        self.lst.contacts.add(self.a)
        res = self.api.post(f'/api/whatsapp/lists/{self.lst.id}/remove_contacts/',
                            {'ids': [self.a.id, self.b.id, 999999]}, format='json')
        self.assertEqual(res.data['removed'], 1)
        self.assertFalse(self.lst.contacts.exists())

    def test_add_to_list_stays_in_the_lists_workspace(self):
        admin = api_for(make_user(role='superadmin'))
        res = admin.post('/api/whatsapp/contacts/add_to_list/',
                         {'client': self.mine.id, 'list_id': self.lst.id,
                          'ids': [self.a.id, self.x.id]}, format='json')
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data['added'], 1)
        self.assertEqual(list(self.lst.contacts.values_list('id', flat=True)), [self.a.id])
        res = admin.post('/api/whatsapp/contacts/add_to_list/',
                         {'client': self.mine.id, 'list_id': self.lst.id, 'ids': [self.a.id]}, format='json')
        self.assertEqual(res.data['added'], 0)

    def test_cancelled_campaign_cannot_be_retried(self):
        tpl = WhatsAppTemplate.objects.create(client=self.mine, name='t', category='MARKETING',
                                              language='en', body='hi', status='approved')
        camp = WhatsAppCampaign.objects.create(client=self.mine, name='c', template=tpl,
                                               contact_list=self.lst, status='cancelled')
        WhatsAppMessage.objects.create(client=self.mine, contact=self.a, campaign=camp,
                                       direction='outbound', status='failed')
        with patch('social_stats.whatsapp_views.send_whatsapp_message.apply_async') as send:
            res = self.api.post(f'/api/whatsapp/campaigns/{camp.id}/retry_failed/')
        self.assertEqual(res.status_code, 400)
        send.assert_not_called()

    def test_opening_a_thread_clears_its_unread_count(self):
        for i in range(3):
            WhatsAppMessage.objects.create(client=self.mine, contact=self.a, direction='inbound',
                                           pinbot_message_id=f'wamid.{i}', message_type='text',
                                           payload={'text': {'body': 'hi'}})
        unread = lambda: self.api.get('/api/whatsapp/inbox/').data['results'][0]['unread_count']  # noqa: E731
        self.assertEqual(unread(), 3)
        self.assertEqual(self.api.get('/api/whatsapp/inbox/thread/', {'contact_id': self.a.id}).status_code, 200)
        self.assertEqual(unread(), 0)

    def test_test_connection_hides_unexpected_errors(self):
        account = WhatsAppAccount(client=self.mine, provider='pinbot', waba_id='W', phone_number_id='P')
        account.api_key = 'k'
        account.save()
        with patch('social_stats.whatsapp_views.client_for_account', side_effect=RuntimeError(LEAK)):
            res = self.api.post(f'/api/whatsapp/accounts/{account.id}/test_connection/')
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.data['error'], 'unknown')
        self.assertNotIn('SECRET', json.dumps(res.data))
