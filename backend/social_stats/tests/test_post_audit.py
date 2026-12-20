# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""Approval audit trail: versions, version-bound approval, publish gates,
history, tracker and CSV export (post_audit*.py)."""
import csv
import io
import uuid
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from social_stats.models import (
    Client, PlatformCredential, PlatformPublishLog, PostApprovalEvent, PostComment, PostRevision,
    UnifiedPost, UserProfile,
)
from social_stats.publishers.base import PublishResult


def make_client(label='ws', requires_approval=True):
    return Client.objects.create(name=label, company=label.title(),
                                 email=f'{label}-{uuid.uuid4().hex[:6]}@example.test',
                                 requires_approval=requires_approval)


def make_user(client, role='client', first='Dana'):
    user = User.objects.create_user(username=f'u-{uuid.uuid4().hex[:10]}', password='x',
                                    email=f'{uuid.uuid4().hex[:6]}@example.test', first_name=first)
    UserProfile.objects.create(user=user, role=role, client=client if role == 'client' else None)
    return user


def api_for(user):
    api = APIClient()
    api.force_authenticate(user)
    return api


def later(days=3):
    return (timezone.now() + timedelta(days=days)).replace(microsecond=0)


def kinds(post):
    return list(PostApprovalEvent.objects.filter(unified_post=post).values_list('kind', flat=True))


class AuditTestBase(TestCase):
    def setUp(self):
        cache.clear()
        for name, target in (('publish', 'social_stats.composer_views.publish_unified_post.delay'),
                             ('notify', 'social_stats.notification_watchers.notify_approver_for_post.delay')):
            patcher = patch(target)
            setattr(self, name, patcher.start())
            self.addCleanup(patcher.stop)
        self.ws = make_client('acme')
        self.other = make_client('rival')
        self.author = make_user(self.ws, first='Alex')
        self.reviewer = make_user(self.ws, first='Dana')
        self.api = api_for(self.author)
        self.review_api = api_for(self.reviewer)

    def create_post(self, **data):
        body = {'client': self.ws.id, 'content': 'Winter menu is here', 'target_platforms': ['facebook'],
                'media_type': 'text'}
        body.update(data)
        res = self.api.post('/api/composer/posts/', body, format='json')
        self.assertEqual(res.status_code, 201, res.content)
        return UnifiedPost.objects.get(pk=res.data['id'])

    def pending_post(self, when=None):
        post = self.create_post()
        UnifiedPost.objects.filter(pk=post.pk).update(status='pending_approval', scheduled_at=when or later())
        post.refresh_from_db()
        return post


class VersionTests(AuditTestBase):
    def test_create_and_edit_write_versions_with_the_author(self):
        post = self.create_post()
        self.assertEqual(post.revision_number, 1)
        v1 = PostRevision.objects.get(unified_post=post, number=1)
        self.assertEqual((v1.created_by, v1.source, v1.content), (self.author, 'composer', 'Winter menu is here'))
        created = PostApprovalEvent.objects.get(unified_post=post, kind='created')
        self.assertEqual((created.actor, created.actor_name, created.channel), (self.author, 'Alex', 'team'))

        res = self.review_api.patch(f'/api/composer/posts/{post.id}/', {'content': 'Winter menu, now with oat milk'},
                                    format='json')
        self.assertEqual(res.status_code, 200, res.content)
        post.refresh_from_db()
        self.assertEqual(post.revision_number, 2)
        edited = PostApprovalEvent.objects.get(unified_post=post, kind='edited')
        self.assertEqual((edited.actor, edited.revision.number), (self.reviewer, 2))

    def test_time_and_status_changes_are_not_new_versions(self):
        post = self.create_post()
        self.api.patch(f'/api/composer/posts/{post.id}/', {'scheduled_at': later(5).isoformat()}, format='json')
        post.refresh_from_db()
        post.status = 'scheduled'
        post.save(update_fields=['status'])
        self.assertEqual(PostRevision.objects.filter(unified_post=post).count(), 1)
        self.assertIn('rescheduled', kinds(post))

    def test_legacy_post_gets_its_old_text_as_version_one(self):
        post = self.create_post(content='Old text')
        PostApprovalEvent.objects.filter(unified_post=post).delete()
        PostRevision.objects.filter(unified_post=post).delete()
        UnifiedPost.objects.filter(pk=post.pk).update(revision_number=0, approved_by=self.reviewer,
                                                      approved_at=timezone.now(), status='scheduled',
                                                      scheduled_at=later())
        post.refresh_from_db()
        post.content = 'New text'
        post.save()
        post.refresh_from_db()
        v1, v2 = PostRevision.objects.filter(unified_post=post).order_by('number')
        self.assertEqual((v1.source, v1.content, v2.content), ('legacy', 'Old text', 'New text'))
        self.assertEqual(post.approved_revision, v1)
        self.assertEqual(post.status, 'pending_approval')          # requires approval: approval was reset
        self.assertIn('approval_reset', kinds(post))

    def test_events_are_append_only(self):
        ev = PostApprovalEvent.objects.filter(unified_post=self.create_post()).first()
        ev.note = 'rewritten'
        with self.assertRaises(ValueError):
            ev.save()


class ApprovalTests(AuditTestBase):
    def approve(self, post, api=None, **body):
        return (api or self.review_api).post(f'/api/composer/posts/{post.id}/approve/', body, format='json')

    def test_approval_is_bound_to_the_version_and_keeps_a_future_time(self):
        post = self.pending_post(when=later(4))
        res = self.approve(post, revision=1, note='Looks good')
        self.assertEqual(res.status_code, 200, res.content)
        post.refresh_from_db()
        self.assertEqual(post.status, 'scheduled')               # not published early
        self.publish.assert_not_called()
        self.assertEqual(post.approved_revision.number, 1)
        ev = PostApprovalEvent.objects.get(unified_post=post, kind='approved')
        self.assertEqual((ev.actor, ev.note, ev.metadata['self_approved']), (self.reviewer, 'Looks good', False))

    def test_approve_without_a_future_time_publishes_now(self):
        post = self.pending_post(when=timezone.now() - timedelta(minutes=5))
        self.assertEqual(self.approve(post).status_code, 200)
        post.refresh_from_db()
        self.assertEqual(post.status, 'queued')
        self.publish.assert_called_once_with(post.id)

    def test_stale_version_is_refused(self):
        post = self.pending_post()
        self.api.patch(f'/api/composer/posts/{post.id}/', {'content': 'Changed meanwhile'}, format='json')
        res = self.approve(post, revision=1)
        self.assertEqual(res.status_code, 409)
        self.assertEqual((res.data['code'], res.data['current_revision']), ('stale_revision', 2))
        post.refresh_from_db()
        self.assertEqual(post.status, 'pending_approval')
        self.assertIsNone(post.approved_revision_id)

    def test_edit_after_approval_resets_it_and_waits_again(self):
        post = self.pending_post()
        self.approve(post, revision=1)
        self.api.patch(f'/api/composer/posts/{post.id}/', {'content': 'Edited after sign-off'}, format='json')
        post.refresh_from_db()
        self.assertEqual(post.status, 'pending_approval')
        self.assertEqual(post.approved_revision.number, 1)       # kept for the record, but outdated
        reset = PostApprovalEvent.objects.get(unified_post=post, kind='approval_reset')
        self.assertEqual(reset.metadata['approved_version'], 1)
        # One "sent for approval" for the edit, not two.
        self.assertEqual(PostApprovalEvent.objects.filter(unified_post=post, kind='submitted', revision__number=2).count(), 1)
        self.notify.assert_called()
        history = self.api.get(f'/api/composer/posts/{post.id}/history/').data
        self.assertEqual(history['approval']['state'], 'approved_outdated')
        self.assertEqual(history['approval']['approved_revision'], 1)
        self.assertEqual(history['revision'], 2)

    def test_title_only_edit_keeps_the_approval(self):
        post = self.pending_post()
        self.approve(post, revision=1)
        self.api.patch(f'/api/composer/posts/{post.id}/', {'title': 'Internal label'}, format='json')
        post.refresh_from_db()
        self.assertEqual(post.status, 'scheduled')
        self.assertEqual(post.approved_revision.number, post.revision_number)

    def test_schedule_waits_for_approval_of_this_version(self):
        post = self.create_post()
        res = self.api.post(f'/api/composer/posts/{post.id}/schedule/', {'scheduled_at': later().isoformat()},
                            format='json')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['status'], 'pending_approval')
        self.notify.assert_called()
        self.assertIn('submitted', kinds(post))

    def test_no_approval_needed_in_a_normal_workspace(self):
        Client.objects.filter(pk=self.ws.pk).update(requires_approval=False)
        post = self.create_post()
        res = self.api.post(f'/api/composer/posts/{post.id}/schedule/', {'scheduled_at': later().isoformat()},
                            format='json')
        self.assertEqual(res.data['status'], 'scheduled')

    def test_request_changes_and_reject_are_recorded(self):
        post = self.pending_post()
        url = f'/api/composer/posts/{post.id}'
        self.assertEqual(self.review_api.post(f'{url}/request_changes/', {}, format='json').status_code, 400)
        res = self.review_api.post(f'{url}/request_changes/', {'note': 'Add the price', 'revision': 1}, format='json')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertTrue(PostComment.objects.filter(unified_post=post, kind='changes_requested').exists())
        self.assertEqual(self.api.get(f'{url}/history/').data['approval']['state'], 'changes_requested')

        self.assertEqual(self.review_api.post(f'{url}/reject/', {}, format='json').status_code, 400)
        res = self.review_api.post(f'{url}/reject/', {'reason': 'Off brand'}, format='json')
        self.assertEqual(res.data['status'], 'cancelled')
        history = self.api.get(f'{url}/history/').data
        self.assertEqual(history['approval']['state'], 'rejected')
        self.assertEqual(history['events'][-1]['note'], 'Off brand')

    def test_self_approval_is_flagged(self):
        post = self.pending_post()
        self.approve(post, api=self.api)
        self.assertTrue(self.api.get(f'/api/composer/posts/{post.id}/history/').data['approval']['self_approved'])

    def test_history_is_tenant_scoped(self):
        post = self.create_post()
        stranger = api_for(make_user(self.other))
        self.assertEqual(stranger.get(f'/api/composer/posts/{post.id}/history/').status_code, 404)
        self.assertEqual(stranger.post(f'/api/composer/posts/{post.id}/approve/', {}).status_code, 404)


@override_settings(CELERY_TASK_ALWAYS_EAGER=True, CELERY_TASK_EAGER_PROPAGATES=True)
@patch('social_stats.notification_watchers.notify_approver_for_post.delay')
class PublishGateTests(TestCase):
    def setUp(self):
        self.ws = make_client('gate')
        self.reviewer = make_user(self.ws)
        PlatformCredential.objects.create(client=self.ws, platform='facebook', access_token='fake-token',
                                          page_id='100', is_active=True)
        self.post = UnifiedPost.objects.create(client=self.ws, content='Approved text', media_type='text',
                                               target_platforms=['facebook'], status='pending_approval')
        from social_stats.post_audit import mark_approved
        mark_approved(self.post, actor=self.reviewer)

    def publish(self):
        from social_stats.orchestrator import publish_unified_post
        fb = __import__('social_stats.publishers.facebook', fromlist=['FacebookPublisher']).FacebookPublisher
        with patch.object(fb, 'publish_text', return_value=PublishResult(
                success=True, platform_post_id='fb1', platform_url='https://facebook.example/p/1')) as m:
            UnifiedPost.objects.filter(pk=self.post.pk).update(status='queued')
            publish_unified_post(self.post.id)
        self.post.refresh_from_db()
        return m

    def test_the_approved_version_goes_live_and_is_recorded(self, _notify):
        self.publish().assert_called_once()
        self.assertEqual(self.post.status, 'published')
        ev = PostApprovalEvent.objects.get(unified_post=self.post, kind='published')
        self.assertEqual((ev.platform, ev.revision.number, ev.metadata['url']),
                         ('facebook', 1, 'https://facebook.example/p/1'))

    def test_content_changed_behind_the_signals_is_blocked(self, notify):
        UnifiedPost.objects.filter(pk=self.post.pk).update(content='Sneaky change')
        self.publish().assert_not_called()
        self.assertEqual(self.post.status, 'pending_approval')
        self.assertIn('publish_blocked', kinds(self.post))
        notify.assert_called()

    def test_retry_after_an_edit_is_blocked_per_platform(self, _notify):
        from social_stats.orchestrator import publish_to_platform
        UnifiedPost.objects.filter(pk=self.post.pk).update(content='Edited between retries', status='publishing')
        publish_to_platform(self.post.id, 'facebook')
        self.post.refresh_from_db()
        self.assertEqual(self.post.status, 'pending_approval')
        self.assertEqual(PlatformPublishLog.objects.get(unified_post=self.post).status, 'pending')

    def test_legacy_approval_still_publishes(self, _notify):
        post = UnifiedPost.objects.create(client=self.ws, content='Approved long ago', media_type='text',
                                          target_platforms=['facebook'], status='queued')
        PostRevision.objects.filter(unified_post=post).delete()
        UnifiedPost.objects.filter(pk=post.pk).update(revision_number=0, approved_by=self.reviewer,
                                                      approved_at=timezone.now())
        self.post = post
        self.publish().assert_called_once()
        self.assertEqual(self.post.status, 'published')

    def test_failures_are_recorded(self, _notify):
        from social_stats.orchestrator import _mark_failed
        log = PlatformPublishLog.objects.create(unified_post=self.post, platform='facebook')
        _mark_failed(log, code='token_expired', message='Reconnect the page')
        ev = PostApprovalEvent.objects.get(unified_post=self.post, kind='publish_failed')
        self.assertEqual((ev.platform, ev.note, ev.metadata['code']), ('facebook', 'Reconnect the page', 'token_expired'))


class ShareLinkApprovalTests(AuditTestBase):
    def link(self):
        res = self.api.post('/api/calendar/share-links/', {
            'start_date': timezone.now().date().isoformat(),
            'end_date': (timezone.now() + timedelta(days=10)).date().isoformat()}, format='json')
        self.assertEqual(res.status_code, 201, res.content)
        return res.data['token']

    def test_customer_approves_the_version_they_saw(self):
        post = self.pending_post()
        token = self.link()
        page = APIClient().get(f'/api/public/calendar-share/{token}/').data
        self.assertEqual(page['items'][0]['revision'], 1)
        self.api.patch(f'/api/composer/posts/{post.id}/', {'content': 'Changed after sharing'}, format='json')

        url = f'/api/public/calendar-share/{token}/feedback/'
        body = {'post': {'type': 'unified', 'id': post.id}, 'decision': 'approve', 'name': 'Sam Rivera'}
        stale = APIClient().post(url, {**body, 'revision': 1}, format='json')
        self.assertEqual((stale.status_code, stale.data['code']), (409, 'stale_revision'))

        ok = APIClient().post(url, {**body, 'revision': 2}, format='json')
        self.assertEqual(ok.status_code, 201, ok.content)
        post.refresh_from_db()
        self.assertEqual((post.status, post.approved_revision.number), ('scheduled', 2))
        ev = PostApprovalEvent.objects.get(unified_post=post, kind='approved')
        self.assertEqual((ev.channel, ev.actor_name, ev.actor_id), ('share_link', 'Sam Rivera', None))
        decisions = APIClient().get(f'/api/public/calendar-share/{token}/').data['decisions']
        self.assertEqual(decisions[f'unified:{post.id}']['revision'], 2)

    def test_customer_change_request_clears_the_approval(self):
        post = self.pending_post()
        self.review_api.post(f'/api/composer/posts/{post.id}/approve/', {}, format='json')
        token = self.link()
        res = APIClient().post(f'/api/public/calendar-share/{token}/feedback/', {
            'post': {'type': 'unified', 'id': post.id}, 'decision': 'changes_requested',
            'name': 'Sam', 'message': 'Use the new logo'}, format='json')
        self.assertEqual(res.status_code, 201, res.content)
        post.refresh_from_db()
        self.assertEqual((post.status, post.approved_revision_id), ('pending_approval', None))
        self.assertEqual(PostApprovalEvent.objects.filter(unified_post=post).last().note, 'Use the new logo')


class TrackerAndExportTests(AuditTestBase):
    def test_tracker_groups(self):
        waiting = self.pending_post()
        sent_back = self.pending_post()
        self.review_api.post(f'/api/composer/posts/{sent_back.id}/request_changes/', {'note': 'Shorter'},
                             format='json')
        outdated = self.pending_post()
        self.review_api.post(f'/api/composer/posts/{outdated.id}/approve/', {}, format='json')
        self.api.patch(f'/api/composer/posts/{outdated.id}/', {'content': 'Edited later'}, format='json')
        failing = self.create_post()
        UnifiedPost.objects.filter(pk=failing.pk).update(status='partial', scheduled_at=timezone.now())
        PlatformPublishLog.objects.create(unified_post=failing, platform='facebook', status='failed',
                                          error_message='Token expired')
        late = self.create_post()
        UnifiedPost.objects.filter(pk=late.pk).update(status='scheduled',
                                                      scheduled_at=timezone.now() - timedelta(hours=2))
        live = self.create_post()
        UnifiedPost.objects.filter(pk=live.pk).update(status='published', published_at=timezone.now())
        make_other = UnifiedPost.objects.create(client=self.other, content='Not mine', status='pending_approval')

        data = self.api.get('/api/approvals/tracker/').data
        ids = {g: [e['id'] for e in items] for g, items in data['groups'].items()}
        self.assertEqual(ids['waiting'], [waiting.id])
        self.assertEqual(ids['changes_requested'], [sent_back.id])
        self.assertEqual(ids['approved_outdated'], [outdated.id])
        self.assertEqual(sorted(ids['needs_attention']), sorted([failing.id, late.id]))
        self.assertEqual(ids['recently_live'], [live.id])
        self.assertNotIn(make_other.id, sum(ids.values(), []))
        entry = data['groups']['changes_requested'][0]
        self.assertEqual((entry['last_decision']['actor'], entry['last_decision']['note']), ('Dana', 'Shorter'))
        self.assertEqual(data['counts']['waiting'], 1)

    def test_csv_export_is_scoped_and_safe(self):
        post = self.pending_post()
        self.review_api.post(f'/api/composer/posts/{post.id}/request_changes/', {'note': '=HYPERLINK("x")'},
                             format='json')
        UnifiedPost.objects.create(client=self.other, content='Rival post')
        res = self.api.get('/api/approvals/audit-export/')
        self.assertEqual(res.status_code, 200)
        self.assertIn('attachment;', res['Content-Disposition'])
        rows = list(csv.reader(io.StringIO(res.content.decode('utf-8-sig'))))
        self.assertEqual(rows[0][:6], ['time', 'workspace', 'post_id', 'post_title', 'version', 'event'])
        self.assertEqual({r[2] for r in rows[1:]}, {str(post.id)})
        note = next(r for r in rows[1:] if r[5] == 'Changes requested')[10]
        self.assertEqual(note, '\'=HYPERLINK("x")')
        self.assertEqual(self.api.get('/api/approvals/audit-export/?start=2026-01-01&end=2026-06-30').status_code, 400)
        self.assertEqual(self.api.get('/api/approvals/audit-export/?start=nope').status_code, 400)

    def test_feed_items_carry_version_and_approval_state(self):
        post = self.pending_post()
        day = post.scheduled_at.date().isoformat()
        item = self.api.get('/api/calendar/feed/', {'start': day, 'end': day}).data['items'][0]
        self.assertEqual((item['revision'], item['approval_state']), (1, 'pending'))


class ApprovalSettingTests(AuditTestBase):
    def setUp(self):
        super().setUp()
        self.ws.requires_approval = False
        self.ws.save(update_fields=['requires_approval'])

    def test_owner_turns_it_on_and_scheduled_posts_wait(self):
        from social_stats.marketplace_models import ActivityLog
        scheduled = self.create_post()
        UnifiedPost.objects.filter(pk=scheduled.pk).update(status='scheduled', scheduled_at=later())
        draft = self.create_post()
        res = self.api.get(f'/api/approvals/settings/?client_id={self.ws.id}')
        self.assertEqual((res.data['requires_approval'], res.data['can_change']), (False, True))

        res = self.api.put('/api/approvals/settings/', {'client_id': self.ws.id, 'requires_approval': True},
                           format='json')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual((res.data['requires_approval'], res.data['moved_to_waiting']), (True, 1))
        scheduled.refresh_from_db()
        draft.refresh_from_db()
        self.assertEqual((scheduled.status, draft.status), ('pending_approval', 'draft'))
        ev = PostApprovalEvent.objects.get(unified_post=scheduled, kind='submitted')
        self.assertEqual((ev.channel, ev.revision.number), ('system', 1))
        self.assertTrue(ActivityLog.objects.filter(client=self.ws, action_type='approval_setting_changed').exists())

        res = self.api.put('/api/approvals/settings/', {'client_id': self.ws.id, 'requires_approval': False},
                           format='json')
        self.assertEqual(res.data['requires_approval'], False)
        scheduled.refresh_from_db()
        self.assertEqual(scheduled.status, 'pending_approval')   # waiting posts stay where they are

    def test_agency_and_strangers_cannot_change_it(self):
        from social_stats.models import Agency, AgencyClientRelation, AgencyMembership
        owner = User.objects.create_user(username=f'o-{uuid.uuid4().hex[:8]}', password='x')
        UserProfile.objects.create(user=owner, role='superadmin')
        agency = Agency.objects.create(name='Pixel Agency', slug=f'pixel-{uuid.uuid4().hex[:6]}', owner_user=owner)
        member = User.objects.create_user(username=f'm-{uuid.uuid4().hex[:8]}', password='x')
        UserProfile.objects.create(user=member, role='client', primary_agency=agency)
        AgencyMembership.objects.create(agency=agency, user=member, role='manager')
        AgencyClientRelation.objects.create(agency=agency, client=self.ws, status='active', initiated_by='agency',
                                            approved_at=timezone.now())
        agency_api = api_for(member)
        res = agency_api.get(f'/api/approvals/settings/?client_id={self.ws.id}')
        self.assertEqual((res.status_code, res.data['can_change']), (200, False))
        res = agency_api.put('/api/approvals/settings/', {'client_id': self.ws.id, 'requires_approval': True},
                             format='json')
        self.assertEqual(res.status_code, 403)
        stranger = api_for(make_user(self.other))
        res = stranger.put('/api/approvals/settings/', {'client_id': self.ws.id, 'requires_approval': True},
                           format='json')
        self.assertEqual(res.status_code, 403)
        self.ws.refresh_from_db()
        self.assertFalse(self.ws.requires_approval)
