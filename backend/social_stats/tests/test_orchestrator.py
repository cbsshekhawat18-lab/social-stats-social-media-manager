"""
Orchestrator integration tests.

Spins up real Client + PlatformCredential + UnifiedPost rows, then mocks
the publisher methods so we can assert the orchestrator:
  - fans out to all target platforms
  - applies platform_overrides
  - persists success rows + transitions parent status to 'published'
  - on partial failure, marks parent 'partial'
  - on TokenExpiredError, deactivates the credential + writes an Alert
  - on PublishError, marks the child 'failed'
  - on retry, sends only to the platforms that have not succeeded yet
"""
from datetime import timedelta
from unittest.mock import MagicMock, patch

from django.test import TestCase, override_settings
from django.utils import timezone

from social_stats.models import (
    Client, PlatformCredential, UnifiedPost, PlatformPublishLog, Alert, EventLog,
)
from social_stats.publishers import (
    PublishResult, TokenExpiredError, PublishError,
)


@override_settings(CELERY_TASK_ALWAYS_EAGER=True, CELERY_TASK_EAGER_PROPAGATES=True)
class OrchestratorTests(TestCase):
    def setUp(self):
        self.client_obj = Client.objects.create(
            name='Acme', company='Acme Inc', email=f'acme-{id(self)}@x.test',
        )
        # Need active credentials for fb + ig
        for p in ('facebook', 'instagram'):
            PlatformCredential.objects.create(
                client=self.client_obj, platform=p,
                access_token='tok',
                page_id='100', instagram_account_id='200',
                is_active=True,
            )

    def _make_post(self, **kwargs):
        defaults = dict(
            client=self.client_obj,
            content='hello world',
            media_type='text',
            target_platforms=['facebook', 'instagram'],
            status='draft',
        )
        defaults.update(kwargs)
        return UnifiedPost.objects.create(**defaults)

    # ── Happy path ───────────────────────────────────────────────────────
    def test_fanout_publishes_to_all_targets_and_marks_published(self):
        post = self._make_post(media_type='text')
        # IG doesn't support text; orchestrator will skip via PublishError(supported=False).
        # For this test we use carousel-style media so both publishers work.
        post.media_type = 'image'
        post.media_urls = ['https://x/img.jpg']
        post.save()

        with patch.object(__import__('social_stats.publishers.facebook', fromlist=['FacebookPublisher']).FacebookPublisher,
                          'publish_image',
                          return_value=PublishResult(success=True, platform_post_id='fb1', platform_url='https://fb/1')) as fb_m, \
             patch.object(__import__('social_stats.publishers.instagram', fromlist=['InstagramPublisher']).InstagramPublisher,
                          'publish_image',
                          return_value=PublishResult(success=True, platform_post_id='ig1', platform_url='https://ig/1')) as ig_m:
            from social_stats.orchestrator import publish_unified_post
            publish_unified_post(post.id)

        post.refresh_from_db()
        self.assertEqual(post.status, 'published')
        self.assertIsNotNone(post.published_at)

        logs = {pl.platform: pl for pl in post.publish_logs.all()}
        self.assertEqual(logs['facebook'].status, 'success')
        self.assertEqual(logs['facebook'].platform_post_id, 'fb1')
        self.assertEqual(logs['instagram'].status, 'success')
        self.assertEqual(logs['instagram'].platform_post_id, 'ig1')

        fb_m.assert_called_once()
        ig_m.assert_called_once()

    # ── Partial: one success, one failed ─────────────────────────────────
    def test_partial_status_when_one_fails(self):
        post = self._make_post(media_type='image', media_urls=['https://x/img.jpg'])
        from social_stats.publishers.facebook import FacebookPublisher
        from social_stats.publishers.instagram import InstagramPublisher

        with patch.object(FacebookPublisher, 'publish_image',
                          return_value=PublishResult(success=True, platform_post_id='fb1')), \
             patch.object(InstagramPublisher, 'publish_image',
                          side_effect=PublishError('IG broken', code='graph_error')):
            from social_stats.orchestrator import publish_unified_post
            publish_unified_post(post.id)

        post.refresh_from_db()
        self.assertEqual(post.status, 'partial')
        logs = {pl.platform: pl for pl in post.publish_logs.all()}
        self.assertEqual(logs['facebook'].status, 'success')
        self.assertEqual(logs['instagram'].status, 'failed')
        self.assertEqual(logs['instagram'].error_code, 'graph_error')

    # ── Token expired: deactivates cred + writes Alert ───────────────────
    def test_token_expired_deactivates_cred_and_writes_alert(self):
        post = self._make_post(media_type='image', media_urls=['https://x/img.jpg'])
        from social_stats.publishers.facebook import FacebookPublisher
        from social_stats.publishers.instagram import InstagramPublisher

        with patch.object(FacebookPublisher, 'publish_image',
                          side_effect=TokenExpiredError('expired')), \
             patch.object(InstagramPublisher, 'publish_image',
                          return_value=PublishResult(success=True, platform_post_id='ig1')):
            from social_stats.orchestrator import publish_unified_post
            publish_unified_post(post.id)

        fb_cred = PlatformCredential.objects.get(client=self.client_obj, platform='facebook')
        self.assertFalse(fb_cred.is_active)

        alerts = Alert.objects.filter(client=self.client_obj, platform='facebook',
                                       alert_type='token_expired')
        self.assertEqual(alerts.count(), 1)

        post.refresh_from_db()
        self.assertEqual(post.status, 'partial')

    # ── No credential: parent fails, no API call attempted ───────────────
    def test_missing_credential_marks_failed(self):
        # Remove the FB cred
        PlatformCredential.objects.filter(client=self.client_obj, platform='facebook').delete()
        post = self._make_post(media_type='image', media_urls=['https://x/img.jpg'],
                               target_platforms=['facebook'])
        from social_stats.orchestrator import publish_unified_post
        publish_unified_post(post.id)

        post.refresh_from_db()
        self.assertEqual(post.status, 'failed')
        log = post.publish_logs.get(platform='facebook')
        self.assertEqual(log.status, 'failed')
        self.assertEqual(log.error_code, 'no_credential')

    # ── Approval gate ────────────────────────────────────────────────────
    def test_approval_gate_blocks_publish_until_approved(self):
        self.client_obj.requires_approval = True
        self.client_obj.save(update_fields=['requires_approval'])
        post = self._make_post(media_type='image', media_urls=['https://x/img.jpg'])

        from social_stats.orchestrator import publish_unified_post
        # First call: should be parked in pending_approval, no API calls.
        with patch('social_stats.publishers.facebook.FacebookPublisher.publish_image') as fb_m:
            publish_unified_post(post.id)
            fb_m.assert_not_called()

        post.refresh_from_db()
        self.assertEqual(post.status, 'pending_approval')

    # ── Status update helper ─────────────────────────────────────────────
    def test_update_unified_post_status_aggregates_children(self):
        from social_stats.orchestrator import update_unified_post_status
        post = self._make_post(media_type='image', media_urls=['https://x/img.jpg'])
        # Manually create logs simulating mixed outcome
        PlatformPublishLog.objects.create(unified_post=post, platform='facebook', status='success')
        PlatformPublishLog.objects.create(unified_post=post, platform='instagram', status='failed')
        update_unified_post_status(post.id)
        post.refresh_from_db()
        self.assertEqual(post.status, 'partial')


@override_settings(CELERY_TASK_ALWAYS_EAGER=True, CELERY_TASK_EAGER_PROPAGATES=True)
class RetryTests(TestCase):
    """Retrying a post must never send it again to a platform that has it."""

    PLATFORMS = ['facebook', 'instagram', 'linkedin', 'youtube', 'google_my_business']

    def setUp(self):
        self.client_obj = Client.objects.create(
            name='Acme', company='Acme Inc', email=f'acme-{id(self)}@x.test',
        )
        self.publishers = {}
        for p in self.PLATFORMS:
            PlatformCredential.objects.create(
                client=self.client_obj, platform=p, access_token='tok', is_active=True,
            )
            self.publishers[p] = MagicMock(name=p)
            self._succeed(p)
        # Every publisher is a mock: nothing in this class can reach a network.
        patcher = patch('social_stats.orchestrator.get_publisher',
                        side_effect=self.publishers.__getitem__)
        patcher.start()
        self.addCleanup(patcher.stop)

    def _succeed(self, platform):
        """Each success returns a new id, so a second send would be visible."""
        send = self.publishers[platform].publish_text

        def ok(*args, **kwargs):
            n = send.call_count
            return PublishResult(success=True, platform_post_id=f'{platform}-{n}',
                                 platform_url=f'https://{platform}.test/{n}')
        send.side_effect = ok

    def _fail(self, platform, message='broken'):
        self.publishers[platform].publish_text.side_effect = PublishError(
            message, code='graph_error')

    def _calls(self):
        return {p: m.publish_text.call_count for p, m in self.publishers.items()
                if m.publish_text.call_count}

    def _make_post(self, platforms=None, **kwargs):
        return UnifiedPost.objects.create(**{
            'client': self.client_obj, 'content': 'hello world', 'media_type': 'text',
            'target_platforms': platforms or self.PLATFORMS, 'status': 'draft', **kwargs,
        })

    def _publish(self, post):
        from social_stats.orchestrator import publish_unified_post
        publish_unified_post(post.id)
        post.refresh_from_db()

    @staticmethod
    def _saved(post, platforms):
        return {
            log.platform: (log.status, log.platform_post_id, log.platform_url, log.completed_at)
            for log in post.publish_logs.filter(platform__in=platforms)
        }

    def test_retry_sends_only_to_the_platforms_that_failed(self):
        succeeded = ['facebook', 'instagram', 'linkedin']
        failed = ['youtube', 'google_my_business']
        for p in failed:
            self._fail(p)
        post = self._make_post()
        self._publish(post)
        self.assertEqual(post.status, 'partial')
        before = self._saved(post, succeeded)

        for p in failed:
            self._succeed(p)
        self._publish(post)

        self.assertEqual(self._calls(), {
            'facebook': 1, 'instagram': 1, 'linkedin': 1,
            'youtube': 2, 'google_my_business': 2,
        })
        self.assertEqual(self._saved(post, succeeded), before)
        self.assertEqual(before['facebook'][1:3], ('facebook-1', 'https://facebook.test/1'))
        self.assertEqual(post.status, 'published')

    def test_retry_where_one_platform_fails_again_stays_partial(self):
        self._fail('youtube')
        self._fail('linkedin')
        post = self._make_post(['facebook', 'youtube', 'linkedin'])
        self._publish(post)

        self._succeed('linkedin')
        self._publish(post)
        self.assertEqual(post.status, 'partial')
        self.assertEqual(self._calls(), {'facebook': 1, 'youtube': 2, 'linkedin': 2})

        # A third attempt has only the one platform left.
        self._succeed('youtube')
        self._publish(post)
        self.assertEqual(post.status, 'published')
        self.assertEqual(self._calls(), {'facebook': 1, 'youtube': 3, 'linkedin': 2})

    def test_retry_clears_old_failures_before_sending_anything(self):
        self._fail('facebook')
        self._fail('youtube')
        post = self._make_post(['facebook', 'youtube'])
        self._publish(post)

        seen = {}

        def look(*args, **kwargs):
            seen.update(post.publish_logs.values_list('platform', 'status'))
            return PublishResult(success=True, platform_post_id='x')
        self.publishers['facebook'].publish_text.side_effect = look
        self._publish(post)
        self.assertEqual(seen, {'facebook': 'publishing', 'youtube': 'pending'})

    def test_retry_still_needs_approval(self):
        self._fail('youtube')
        post = self._make_post(['facebook', 'youtube'])
        self._publish(post)
        self.client_obj.requires_approval = True
        self.client_obj.save(update_fields=['requires_approval'])

        self._publish(post)
        self.assertEqual(post.status, 'pending_approval')
        self.assertEqual(self._calls(), {'facebook': 1, 'youtube': 1})

    def test_nothing_is_sent_when_every_target_already_succeeded(self):
        post = self._make_post(['facebook', 'instagram'], status='partial')
        for p in post.target_platforms:
            PlatformPublishLog.objects.create(
                unified_post=post, platform=p, status='success', platform_post_id=f'{p}-old')
        self._publish(post)
        self.assertEqual(self._calls(), {})
        self.assertEqual(post.status, 'published')

    def test_redelivered_task_does_not_publish_again(self):
        from social_stats.orchestrator import publish_to_platform
        post = self._make_post(['facebook'], status='publishing')
        PlatformPublishLog.objects.create(
            unified_post=post, platform='facebook', status='success',
            platform_post_id='fb-old', platform_url='https://facebook.test/old',
            completed_at=timezone.now())
        before = self._saved(post, ['facebook'])

        publish_to_platform(post.id, 'facebook')
        publish_to_platform(post.id, 'facebook')

        post.refresh_from_db()
        self.assertEqual(self._calls(), {})
        self.assertEqual(self._saved(post, ['facebook']), before)
        self.assertEqual(post.status, 'published')
        self.assertEqual(EventLog.objects.filter(event_type='post.published').count(), 1)

    def test_redelivered_task_leaves_a_cancelled_post_cancelled(self):
        from social_stats.orchestrator import publish_to_platform
        post = self._make_post(['facebook'], status='cancelled')
        PlatformPublishLog.objects.create(
            unified_post=post, platform='facebook', status='success')
        publish_to_platform(post.id, 'facebook')
        post.refresh_from_db()
        self.assertEqual(self._calls(), {})
        self.assertEqual(post.status, 'cancelled')

    def test_not_partial_while_a_platform_is_still_in_progress(self):
        from social_stats.orchestrator import update_unified_post_status
        post = self._make_post(['facebook', 'instagram', 'youtube'], status='publishing')
        for p, status in (('facebook', 'success'), ('instagram', 'failed')):
            PlatformPublishLog.objects.create(unified_post=post, platform=p, status=status)
        waiting = PlatformPublishLog.objects.create(
            unified_post=post, platform='youtube', status='pending')

        for status, expected in (('pending', 'publishing'), ('publishing', 'publishing'),
                                 ('success', 'partial')):
            waiting.status = status
            waiting.save(update_fields=['status'])
            update_unified_post_status(post.id)
            post.refresh_from_db()
            self.assertEqual(post.status, expected, status)

    def test_a_platform_removed_from_the_post_does_not_count(self):
        self._fail('youtube')
        post = self._make_post(['facebook', 'youtube'])
        self._publish(post)
        post.target_platforms = ['facebook']
        post.save(update_fields=['target_platforms'])

        self._publish(post)
        self.assertEqual(post.status, 'published')
        self.assertEqual(self._calls(), {'facebook': 1, 'youtube': 1})

    def test_post_failed_event_carries_the_reason(self):
        self._fail('facebook', 'Page token was revoked')
        self._fail('instagram', 'Page token was revoked')
        post = self._make_post(['facebook', 'instagram'])
        self._publish(post)
        self.assertEqual(post.status, 'failed')
        event = EventLog.objects.get(event_type='post.failed')
        self.assertEqual(event.payload, {
            'post_id': post.id, 'reason': 'Page token was revoked'})


@override_settings(CELERY_TASK_ALWAYS_EAGER=True)
class SchedulerTests(TestCase):
    def setUp(self):
        self.client_obj = Client.objects.create(
            name='Acme', company='Acme Inc', email=f'acme-{id(self)}@x.test',
        )
        PlatformCredential.objects.create(
            client=self.client_obj, platform='facebook',
            access_token='tok', page_id='100', is_active=True,
        )

    def test_process_scheduled_posts_picks_up_due_posts(self):
        post = UnifiedPost.objects.create(
            client=self.client_obj,
            content='hi', media_type='text',
            target_platforms=['facebook'],
            status='scheduled',
            scheduled_at=timezone.now() - timedelta(seconds=30),
        )
        with patch('social_stats.publishers.facebook.FacebookPublisher.publish_text',
                   return_value=PublishResult(success=True, platform_post_id='fb1')) as fb_m:
            from social_stats.scheduler import process_scheduled_posts
            n = process_scheduled_posts()

        self.assertEqual(n, 1)
        fb_m.assert_called_once()
        post.refresh_from_db()
        self.assertEqual(post.status, 'published')

    def test_process_scheduled_posts_skips_future_posts(self):
        UnifiedPost.objects.create(
            client=self.client_obj,
            content='later', media_type='text',
            target_platforms=['facebook'],
            status='scheduled',
            scheduled_at=timezone.now() + timedelta(hours=1),
        )
        from social_stats.scheduler import process_scheduled_posts
        with patch('social_stats.publishers.facebook.FacebookPublisher.publish_text') as fb_m:
            n = process_scheduled_posts()
        self.assertEqual(n, 0)
        fb_m.assert_not_called()
