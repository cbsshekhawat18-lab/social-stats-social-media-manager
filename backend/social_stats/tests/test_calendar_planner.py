# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""Calendar feed, backlog and drag-and-drop rescheduling."""
import uuid
from datetime import timedelta
from unittest import mock

from django.contrib.auth.models import User
from django.core.cache import cache
from django.db import connection
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from social_stats.models import (
    CalendarNote, CalendarPost, CalendarShareLink, Client, PlatformCredential, PlatformPublishLog,
    PostComment, PostEngagement, UnifiedPost, UserAIPreference, UserProfile,
)


def make_client(label='ws'):
    return Client.objects.create(
        name=label, company=label.title(),
        email=f'{label}-{uuid.uuid4().hex[:6]}@example.test',
    )


def make_user(role='client', client=None):
    user = User.objects.create_user(
        username=f'u-{uuid.uuid4().hex[:10]}', password='x',
        email=f'{uuid.uuid4().hex[:6]}@example.test',
    )
    UserProfile.objects.create(user=user, role=role, client=client if role == 'client' else None)
    return user


def api_for(user):
    api = APIClient()
    api.force_authenticate(user)
    return api


def day(offset, hour=10):
    base = timezone.now().replace(hour=hour, minute=0, second=0, microsecond=0)
    return base + timedelta(days=offset)


class FeedTestBase(TestCase):
    def setUp(self):
        self.ws = make_client('acme')
        self.other = make_client('rival')
        self.owner = make_user('client', self.ws)
        self.admin = make_user('superadmin')
        self.api = api_for(self.owner)
        self.start = (timezone.now() - timedelta(days=3)).date()
        self.end = (timezone.now() + timedelta(days=20)).date()

    def feed(self, api=None, **params):
        params.setdefault('start', self.start.isoformat())
        params.setdefault('end', self.end.isoformat())
        return (api or self.api).get('/api/calendar/feed/', params)


class CalendarFeedTests(FeedTestBase):
    def test_merges_every_source_in_range(self):
        PlatformCredential.objects.create(client=self.ws, platform='facebook', access_token='fake-token',
                                          page_name='Acme Page')
        UnifiedPost.objects.create(client=self.ws, content='Hello both', status='scheduled',
                                   target_platforms=['facebook', 'instagram'], scheduled_at=day(2),
                                   tags=['launch'])
        CalendarPost.objects.create(client=self.ws, platform='linkedin', status='draft',
                                    caption='Legacy post', scheduled_at=day(3))
        CalendarNote.objects.create(client=self.ws, date=day(4).date(), title='Holiday',
                                    is_client_visible=True)
        # out of range — must not appear
        UnifiedPost.objects.create(client=self.ws, content='Far away', status='scheduled',
                                   target_platforms=['facebook'], scheduled_at=day(60))

        res = self.feed()
        self.assertEqual(res.status_code, 200, res.content)
        items = res.data['items']
        kinds = sorted((i['kind'], i['source']['type'], i.get('platform')) for i in items)
        self.assertEqual(kinds, [
            ('note', 'note', ''),
            ('post', 'calendar', 'linkedin'),
            ('post', 'unified', 'facebook'),
            ('post', 'unified', 'instagram'),
        ])
        fb = next(i for i in items if i['platform'] == 'facebook')
        self.assertEqual(fb['account']['name'], 'Acme Page')
        self.assertEqual(fb['status'], 'scheduled')
        self.assertEqual(fb['tags'], ['launch'])
        self.assertTrue(fb['can_drag'])
        for key in ('kind', 'id', 'source', 'client', 'platform', 'account', 'status', 'scheduled_at',
                    'published_at', 'text_preview', 'thumbnail', 'tags', 'can_edit', 'can_drag', 'metrics'):
            self.assertIn(key, fb)
        self.assertEqual(res.data['counts']['scheduled'], 2)
        self.assertEqual(res.data['counts']['draft'], 1)

    def test_statuses_are_normalised_per_platform(self):
        post = UnifiedPost.objects.create(client=self.ws, content='Mixed', status='partial',
                                          target_platforms=['facebook', 'instagram'],
                                          scheduled_at=day(-1), published_at=day(-1))
        ok = PlatformPublishLog.objects.create(unified_post=post, platform='facebook', status='success',
                                               completed_at=day(-1))
        PostEngagement.objects.create(publish_log=ok, likes=7, comments=2)
        PlatformPublishLog.objects.create(unified_post=post, platform='instagram', status='failed',
                                          error_message='Token expired')
        UnifiedPost.objects.create(client=self.ws, content='Waiting', status='pending_approval',
                                   target_platforms=['linkedin'], scheduled_at=day(1))
        UnifiedPost.objects.create(client=self.ws, content='Gone', status='cancelled',
                                   target_platforms=['linkedin'], scheduled_at=day(1))

        items = {i['platform']: i for i in self.feed().data['items']}
        self.assertEqual(items['facebook']['status'], 'published')
        self.assertEqual(items['facebook']['metrics']['likes'], 7)
        self.assertFalse(items['facebook']['can_drag'])
        self.assertEqual(items['instagram']['status'], 'failed')
        self.assertTrue(items['instagram']['can_retry'])
        self.assertEqual(items['instagram']['error'], 'Token expired')
        self.assertEqual(items['linkedin']['status'], 'needs_approval')
        self.assertEqual(len(items), 3)  # cancelled post hidden

    def test_recurring_posts_expand_inside_range_capped(self):
        UnifiedPost.objects.create(client=self.ws, content='Daily tip', status='scheduled',
                                   target_platforms=['facebook'], scheduled_at=day(-30),
                                   is_recurring=True, recurrence_rule='FREQ=DAILY')
        items = self.feed().data['items']
        occ = [i for i in items if i['kind'] == 'occurrence']
        # range is 24 days long → one occurrence per day, all read-only
        self.assertGreaterEqual(len(occ), 23)
        self.assertLessEqual(len(occ), 50)
        self.assertTrue(all(not i['can_drag'] and i['status'] == 'scheduled' for i in occ))
        self.assertEqual(len({i['id'] for i in occ}), len(occ))

    def test_filters(self):
        UnifiedPost.objects.create(client=self.ws, content='A', status='scheduled',
                                   target_platforms=['facebook'], scheduled_at=day(1), tags=['Promo'])
        UnifiedPost.objects.create(client=self.ws, content='B', status='draft',
                                   target_platforms=['instagram'], scheduled_at=day(2))
        CalendarNote.objects.create(client=self.ws, date=day(1).date(), title='n', is_client_visible=True)

        self.assertEqual([i['platform'] for i in self.feed(platforms='instagram').data['items']], ['instagram'])
        self.assertEqual([i['status'] for i in self.feed(statuses='scheduled').data['items']], ['scheduled'])
        self.assertEqual([i['text_preview'] for i in self.feed(tags='promo').data['items']], ['A'])
        self.assertEqual(len(self.feed().data['items']), 3)

    def test_tenant_isolation(self):
        UnifiedPost.objects.create(client=self.other, content='Secret', status='scheduled',
                                   target_platforms=['facebook'], scheduled_at=day(1))
        CalendarNote.objects.create(client=self.other, date=day(1).date(), title='Secret note',
                                    is_client_visible=True)
        self.assertEqual(self.feed().data['items'], [])
        res = self.feed(client_id=self.other.id)
        self.assertEqual(res.status_code, 403)
        # superadmin may look at any workspace
        res = self.feed(api=api_for(self.admin), client_id=self.other.id)
        self.assertEqual(len(res.data['items']), 2)

    def test_client_users_only_see_client_visible_notes(self):
        CalendarNote.objects.create(client=self.ws, date=day(1).date(), title='Internal')
        CalendarNote.objects.create(client=self.ws, date=day(1).date(), title='Shared', is_client_visible=True)
        titles = [i['title'] for i in self.feed().data['items']]
        self.assertEqual(titles, ['Shared'])

    def test_range_cap_and_bad_dates(self):
        res = self.feed(start='2026-01-01', end='2026-03-15')
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.data['max_days'], 62)
        self.assertEqual(self.feed(start='nope').status_code, 400)
        self.assertEqual(self.feed(start='2026-03-10', end='2026-03-01').status_code, 400)
        self.assertEqual(self.feed(start='2026-01-01', end='2026-03-02').status_code, 200)

    def test_end_date_is_inclusive_and_single_day_works(self):
        when = day(5, hour=12)
        UnifiedPost.objects.create(client=self.ws, content='Last day', status='scheduled',
                                   target_platforms=['facebook'], scheduled_at=when)
        one_day = self.feed(start=when.date().isoformat(), end=when.date().isoformat())
        self.assertEqual(one_day.status_code, 200, one_day.content)
        self.assertEqual([i['text_preview'] for i in one_day.data['items']], ['Last day'])
        week = self.feed(start=(when - timedelta(days=6)).date().isoformat(), end=when.date().isoformat())
        self.assertEqual([i['text_preview'] for i in week.data['items']], ['Last day'])

    def test_query_count_does_not_grow_with_posts(self):
        def run():
            with CaptureQueriesContext(connection) as ctx:
                self.assertEqual(self.feed().status_code, 200)
            return len(ctx.captured_queries)

        def add(n):
            for k in range(n):
                p = UnifiedPost.objects.create(client=self.ws, content=f'p{k}', status='published',
                                               target_platforms=['facebook', 'instagram'],
                                               scheduled_at=day(1), published_at=day(1))
                log = PlatformPublishLog.objects.create(unified_post=p, platform='facebook', status='success')
                PostEngagement.objects.create(publish_log=log, likes=k)
                CalendarPost.objects.create(client=self.ws, platform='linkedin', status='scheduled',
                                            scheduled_at=day(2))
        add(2)
        small = run()
        add(15)
        self.assertEqual(run(), small)

    def test_feed_requires_login(self):
        self.assertIn(APIClient().get('/api/calendar/feed/', {'start': '2026-01-01', 'end': '2026-01-02'})
                      .status_code, (401, 403))


class ChannelsTests(FeedTestBase):
    def test_channels_and_workspaces_are_scoped(self):
        PlatformCredential.objects.create(client=self.ws, platform='instagram', access_token='fake-token',
                                          page_name='Acme IG')
        PlatformCredential.objects.create(client=self.other, platform='facebook', access_token='fake-token')
        res = self.api.get('/api/calendar/channels/')
        self.assertEqual(res.status_code, 200)
        self.assertEqual([w['name'] for w in res.data['workspaces']], ['Acme'])
        self.assertEqual([(c['platform'], c['name']) for c in res.data['channels']], [('instagram', 'Acme IG')])
        admin = api_for(self.admin).get('/api/calendar/channels/')
        self.assertEqual(len(admin.data['channels']), 2)


class BacklogTests(FeedTestBase):
    def test_backlog_lists_undated_drafts_only(self):
        UnifiedPost.objects.create(client=self.ws, content='Idea', status='draft')
        UnifiedPost.objects.create(client=self.ws, content='Dated', status='draft', scheduled_at=day(2))
        CalendarPost.objects.create(client=self.ws, platform='facebook', status='draft', caption='Old idea')
        UnifiedPost.objects.create(client=self.other, content='Not mine', status='draft')
        res = self.api.get('/api/calendar/backlog/')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(sorted(i['text_preview'] for i in res.data['items']), ['Idea', 'Old idea'])


class RescheduleTests(FeedTestBase):
    def move(self, post, when, api=None):
        return (api or self.api).post(f'/api/composer/posts/{post.id}/reschedule/',
                                      {'scheduled_at': when.isoformat()}, format='json')

    def test_moves_a_scheduled_post(self):
        post = UnifiedPost.objects.create(client=self.ws, content='x', status='scheduled',
                                          target_platforms=['facebook'], scheduled_at=day(2))
        res = self.move(post, day(5, hour=14))
        self.assertEqual(res.status_code, 200, res.content)
        post.refresh_from_db()
        self.assertEqual(post.scheduled_at, day(5, hour=14))
        self.assertEqual(post.status, 'scheduled')

    def test_draft_stays_draft_and_failed_becomes_scheduled(self):
        draft = UnifiedPost.objects.create(client=self.ws, content='d', status='draft', scheduled_at=day(2))
        failed = UnifiedPost.objects.create(client=self.ws, content='f', status='failed', scheduled_at=day(-2))
        self.assertEqual(self.move(draft, day(3)).status_code, 200)
        self.assertEqual(self.move(failed, day(3)).status_code, 200)
        draft.refresh_from_db(); failed.refresh_from_db()
        self.assertEqual(draft.status, 'draft')
        self.assertEqual(failed.status, 'scheduled')

    def test_refuses_past_and_published(self):
        post = UnifiedPost.objects.create(client=self.ws, content='x', status='scheduled', scheduled_at=day(2))
        res = self.move(post, day(-1))
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.data['code'], 'in_past')
        for status in ('published', 'publishing', 'partial', 'queued', 'cancelled'):
            p = UnifiedPost.objects.create(client=self.ws, content=status, status=status, scheduled_at=day(1))
            res = self.move(p, day(4))
            self.assertEqual(res.status_code, 400, status)
            self.assertEqual(res.data['code'], 'not_movable')
            p.refresh_from_db()
            self.assertEqual(p.scheduled_at, day(1))

    def test_other_tenant_cannot_move(self):
        post = UnifiedPost.objects.create(client=self.other, content='x', status='scheduled', scheduled_at=day(2))
        self.assertEqual(self.move(post, day(4)).status_code, 404)

    def test_calendar_post_reschedule_still_refuses_past_and_published(self):
        cp = CalendarPost.objects.create(client=self.ws, platform='facebook', status='published',
                                         published_at=day(-1))
        res = self.api.post(f'/api/calendar/posts/{cp.id}/reschedule/',
                            {'scheduled_at': day(3).isoformat()}, format='json')
        self.assertEqual(res.status_code, 400)
        cp2 = CalendarPost.objects.create(client=self.ws, platform='facebook', status='scheduled',
                                          scheduled_at=day(2))
        res = self.api.post(f'/api/calendar/posts/{cp2.id}/reschedule/',
                            {'scheduled_at': day(-3).isoformat()}, format='json')
        self.assertEqual(res.status_code, 400)


# ═════════════════════════════════════════════════════════════════════════════
# Share links
# ═════════════════════════════════════════════════════════════════════════════

class ShareLinkTests(FeedTestBase):
    def setUp(self):
        super().setUp()
        cache.clear()
        self.post = UnifiedPost.objects.create(client=self.ws, content='Approve me', status='pending_approval',
                                               target_platforms=['facebook'], scheduled_at=day(3))
        self.hidden = UnifiedPost.objects.create(client=self.ws, content='Not shared', status='scheduled',
                                                 target_platforms=['facebook'], scheduled_at=day(30))
        CalendarNote.objects.create(client=self.ws, date=day(2).date(), title='Team only')

    def create(self, **body):
        body.setdefault('start_date', self.start.isoformat())
        body.setdefault('end_date', self.end.isoformat())
        return self.api.post('/api/calendar/share-links/', body, format='json')

    def public(self, token):
        return APIClient().get(f'/api/public/calendar-share/{token}/')

    def feedback(self, token, **body):
        body.setdefault('post', {'type': 'unified', 'id': self.post.id})
        return APIClient().post(f'/api/public/calendar-share/{token}/feedback/', body, format='json')

    def test_create_view_and_read_only_payload(self):
        res = self.create(label='December plan')
        self.assertEqual(res.status_code, 201, res.content)
        token = res.data['token']
        self.assertTrue(res.data['path'].endswith(token))
        page = self.public(token)
        self.assertEqual(page.status_code, 200)
        self.assertEqual(page.data['workspace'], 'Acme')
        texts = [i['text_preview'] for i in page.data['items']]
        self.assertEqual(texts, ['Approve me'])           # out-of-range post + internal note hidden
        item = page.data['items'][0]
        for private in ('can_edit', 'can_drag', 'created_by', 'error', 'metrics', 'tags'):
            self.assertNotIn(private, item)
        self.assertEqual(CalendarShareLink.objects.get().view_count, 1)

    def test_link_for_selected_posts_only(self):
        res = self.create(start_date='', end_date='', post_refs=[{'type': 'unified', 'id': self.hidden.id}])
        self.assertEqual(res.status_code, 201, res.content)
        texts = [i['text_preview'] for i in self.public(res.data['token']).data['items']]
        self.assertEqual(texts, ['Not shared'])

    def test_tampered_expired_and_revoked_tokens_fail(self):
        token = self.create().data['token']
        self.assertEqual(self.public(token[:-2] + 'xx').status_code, 404)
        link = CalendarShareLink.objects.get()
        link.expires_at = timezone.now() - timedelta(minutes=1)
        link.save()
        self.assertEqual(self.public(token).status_code, 404)
        link.expires_at = timezone.now() + timedelta(days=1)
        link.save()
        self.assertEqual(self.public(token).status_code, 200)
        res = self.api.post(f'/api/calendar/share-links/{link.id}/revoke/')
        self.assertEqual(res.status_code, 200)
        self.assertFalse(res.data['is_active'])
        self.assertEqual(self.public(token).status_code, 404)
        self.assertEqual(self.feedback(token, decision='approve').status_code, 404)

    def test_other_tenant_cannot_create_list_or_revoke(self):
        stranger = api_for(make_user('client', self.other))
        res = stranger.post('/api/calendar/share-links/', {
            'client_id': self.ws.id, 'start_date': '2026-01-01', 'end_date': '2026-01-05'}, format='json')
        self.assertEqual(res.status_code, 403)
        self.create()
        self.assertEqual(stranger.get('/api/calendar/share-links/').data['items'], [])
        link = CalendarShareLink.objects.get()
        self.assertEqual(stranger.post(f'/api/calendar/share-links/{link.id}/revoke/').status_code, 404)

    def test_approve_schedules_future_post_without_publishing(self):
        token = self.create().data['token']
        with mock.patch('social_stats.orchestrator.publish_unified_post.delay') as publish:
            res = self.feedback(token, decision='approve', name='Dana')
        self.assertEqual(res.status_code, 201, res.content)
        publish.assert_not_called()
        self.post.refresh_from_db()
        self.assertEqual(self.post.status, 'scheduled')
        self.assertIsNotNone(self.post.approved_at)
        c = PostComment.objects.get()
        self.assertEqual((c.kind, c.author_name, c.share_link_id), ('approve', 'Dana', CalendarShareLink.objects.get().id))
        page = self.public(token)
        self.assertEqual(page.data['decisions'][f'unified:{self.post.id}']['decision'], 'approve')

    def test_request_changes_needs_a_message_and_keeps_status(self):
        token = self.create().data['token']
        self.assertEqual(self.feedback(token, decision='changes_requested').status_code, 400)
        res = self.feedback(token, decision='changes_requested', message='Use the blue photo')
        self.assertEqual(res.status_code, 201)
        self.post.refresh_from_db()
        self.assertEqual(self.post.status, 'pending_approval')
        self.assertEqual(PostComment.objects.get().body, 'Use the blue photo')

    def test_feedback_only_on_posts_in_the_link(self):
        token = self.create().data['token']
        res = self.feedback(token, decision='approve', post={'type': 'unified', 'id': self.hidden.id})
        self.assertEqual(res.status_code, 404)
        foreign = UnifiedPost.objects.create(client=self.other, content='x', status='pending_approval',
                                             scheduled_at=day(3))
        res = self.feedback(token, decision='approve', post={'type': 'unified', 'id': foreign.id})
        self.assertEqual(res.status_code, 404)
        foreign.refresh_from_db()
        self.assertEqual(foreign.status, 'pending_approval')

    def test_feedback_can_be_turned_off(self):
        token = self.create(allow_feedback=False).data['token']
        self.assertEqual(self.feedback(token, decision='approve').status_code, 403)

    def test_public_endpoints_are_rate_limited(self):
        token = self.create().data['token']
        codes = [self.feedback(token, decision='comment', message=f'hi {n}').status_code for n in range(12)]
        self.assertIn(429, codes)
        self.assertEqual(codes[0], 201)


class CommentTests(FeedTestBase):
    def test_thread_and_count_on_card(self):
        post = UnifiedPost.objects.create(client=self.ws, content='x', status='scheduled',
                                          target_platforms=['facebook'], scheduled_at=day(2))
        res = self.api.post('/api/calendar/comments/', {'post_type': 'unified', 'post_id': post.id,
                                                        'body': 'Looks good'}, format='json')
        self.assertEqual(res.status_code, 201, res.content)
        listing = self.api.get('/api/calendar/comments/', {'post_type': 'unified', 'post_id': post.id})
        self.assertEqual([c['body'] for c in listing.data['items']], ['Looks good'])
        self.assertTrue(listing.data['items'][0]['can_delete'])
        self.assertEqual(self.feed().data['items'][0]['comment_count'], 1)
        self.assertEqual(self.api.delete(f'/api/calendar/comments/{res.data["id"]}/').status_code, 204)

    def test_comments_are_tenant_scoped(self):
        post = UnifiedPost.objects.create(client=self.other, content='x', status='draft')
        res = self.api.post('/api/calendar/comments/', {'post_type': 'unified', 'post_id': post.id,
                                                        'body': 'sneaky'}, format='json')
        self.assertEqual(res.status_code, 404)
        self.assertEqual(PostComment.objects.count(), 0)


# ═════════════════════════════════════════════════════════════════════════════
# Optional AI
# ═════════════════════════════════════════════════════════════════════════════

@override_settings(ANTHROPIC_API_KEY='sk-test-not-a-real-key')
class CalendarAITests(FeedTestBase):
    def setUp(self):
        super().setUp()
        cache.clear()
        self.post = UnifiedPost.objects.create(client=self.ws, content='Original text', status='scheduled',
                                               target_platforms=['facebook'], scheduled_at=day(2))

    def assist(self, **body):
        return self.api.post('/api/calendar/ai/assist/', body, format='json')

    def test_settings_report_state(self):
        res = self.api.get('/api/calendar/ai/settings/')
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.data['enabled'])
        self.assertFalse(res.data['ai_autocomplete'])
        self.assertIsNotNone(res.data['quota'])

    @override_settings(ANTHROPIC_API_KEY='')
    def test_everything_off_without_api_key(self):
        self.assertFalse(self.api.get('/api/calendar/ai/settings/').data['enabled'])
        res = self.assist(action='rewrite', text='hi', style='shorter')
        self.assertEqual(res.status_code, 403)
        self.assertEqual(res.data['code'], 'ai_disabled')

    def test_workspace_switch_turns_every_ai_endpoint_off(self):
        res = self.api.put('/api/calendar/ai/settings/', {'workspace_enabled': False}, format='json')
        self.assertEqual(res.status_code, 200)
        self.assertFalse(res.data['enabled'])
        with mock.patch('social_stats.ai.AIClient.extract_json') as call:
            for url, body in [
                ('/api/calendar/ai/assist/', {'action': 'write', 'idea': 'x'}),
                ('/api/calendar/ai/autocomplete/', {'text': 'hello there friends'}),
                ('/api/calendar/ai/plan-week/', {'goal': 'launch'}),
                ('/api/calendar/ai/add-drafts/', {'ideas': [{'text': 'x'}]}),
            ]:
                r = self.api.post(url, body, format='json')
                self.assertEqual(r.status_code, 403, url)
                self.assertEqual(r.data['code'], 'ai_disabled')
            call.assert_not_called()

    def test_user_preference_turns_ai_off_for_that_user_only(self):
        self.api.put('/api/calendar/ai/settings/', {'show_ai_suggestions': False}, format='json')
        self.assertEqual(self.assist(action='write', idea='x').status_code, 403)
        teammate = make_user('staff')
        teammate.profile.assigned_clients.add(self.ws)
        res = api_for(teammate).get('/api/calendar/ai/settings/', {'client_id': self.ws.id})
        self.assertTrue(res.data['enabled'])

    def test_autocomplete_needs_opt_in(self):
        with mock.patch('social_stats.ai.AIClient.complete', return_value='and more') as call:
            r = self.api.post('/api/calendar/ai/autocomplete/', {'text': 'Our new menu is here'}, format='json')
            self.assertEqual(r.status_code, 403)
            UserAIPreference.objects.create(user=self.owner, ai_autocomplete=True)
            r = self.api.post('/api/calendar/ai/autocomplete/', {'text': 'Our new menu is here'}, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['completion'], ' and more')
        call.assert_called_once()

    def test_assist_returns_suggestions_and_never_changes_posts(self):
        before = list(UnifiedPost.objects.values_list('id', 'content', 'status', 'scheduled_at'))
        with mock.patch('social_stats.ai.AIClient.extract_json',
                        return_value={'options': ['Short one', 'Short two']}):
            r = self.assist(action='rewrite', text='Original text', style='shorter')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual([s['text'] for s in r.data['suggestions']], ['Short one', 'Short two'])
        with mock.patch('social_stats.ai.AIClient.extract_json',
                        return_value={'variants': [{'platform': 'twitter', 'text': 'x' * 300},
                                                   {'platform': 'linkedin', 'text': 'fine'}]}):
            r = self.assist(action='adapt', text='Original text', platforms=['twitter', 'linkedin'])
        variants = {v['platform']: v for v in r.data['suggestions']}
        self.assertTrue(variants['twitter']['over_limit'])
        self.assertEqual(variants['twitter']['limit'], 280)
        self.assertFalse(variants['linkedin']['over_limit'])
        self.assertEqual(list(UnifiedPost.objects.values_list('id', 'content', 'status', 'scheduled_at')), before)

    def test_ai_failure_is_a_friendly_error(self):
        from social_stats.ai import AIError
        with mock.patch('social_stats.ai.AIClient.extract_json', side_effect=AIError('boom: secret detail')):
            r = self.assist(action='write', idea='x')
        self.assertEqual(r.status_code, 503)
        self.assertNotIn('secret', r.data['error'])

    def test_plan_week_saves_nothing_and_add_drafts_only_adds_ticked_drafts(self):
        from social_stats.models import PostingSchedule
        for dow in range(7):
            PostingSchedule.objects.create(client=self.ws, platform='facebook', day_of_week=dow, hour=9, minute=0)
        count = UnifiedPost.objects.count()
        ideas = {'ideas': [{'title': f'Idea {n}', 'text': f'Text {n}', 'platform': 'facebook', 'why': 'w'}
                           for n in range(3)]}
        with mock.patch('social_stats.ai.AIClient.extract_json', return_value=ideas):
            r = self.api.post('/api/calendar/ai/plan-week/', {'goal': 'Launch week', 'count': 3,
                                                              'platforms': ['facebook']}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(len(r.data['ideas']), 3)
        self.assertTrue(all(i['scheduled_at'] for i in r.data['ideas']))
        self.assertEqual(UnifiedPost.objects.count(), count)

        ticked = [r.data['ideas'][0], r.data['ideas'][2]]
        r = self.api.post('/api/calendar/ai/add-drafts/', {'ideas': ticked, 'goal': 'Launch week'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        new = UnifiedPost.objects.filter(id__in=r.data['created'])
        self.assertEqual(sorted(new.values_list('content', flat=True)), ['Text 0', 'Text 2'])
        self.assertEqual(set(new.values_list('status', flat=True)), {'draft'})
        self.assertTrue(all(p.ai_generated and p.scheduled_at for p in new))

    def test_best_times_and_next_slot_need_no_ai(self):
        with override_settings(ANTHROPIC_API_KEY=''):
            r = self.api.get('/api/calendar/best-times/', {'platform': 'instagram'})
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.data['source'], 'industry')
            self.assertTrue(2 <= len(r.data['times']) <= 3)
            from social_stats.models import PostingSchedule
            PostingSchedule.objects.create(client=self.ws, platform='facebook', day_of_week=0, hour=9, minute=0)
            r = self.api.get('/api/calendar/next-slot/', {'platform': 'facebook'})
            self.assertEqual(r.status_code, 200, r.content)
            self.assertEqual(r.data['source'], 'schedule')

    def test_find_gaps(self):
        PlatformCredential.objects.create(client=self.ws, platform='facebook', access_token='fake-token')
        start = timezone.now().date()
        r = self.api.get('/api/calendar/find-gaps/', {'start': start.isoformat(),
                                                      'end': (start + timedelta(days=6)).isoformat()})
        self.assertEqual(r.status_code, 200)
        gap_days = {g['date'] for g in r.data['gaps']}
        self.assertNotIn(day(2).astimezone(timezone.get_current_timezone()).date().isoformat(), gap_days)
        self.assertGreaterEqual(len(gap_days), 5)
