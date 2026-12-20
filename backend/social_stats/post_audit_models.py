# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Approval audit trail for composer posts.

- PostRevision: a numbered snapshot of everything that decides how a post
  looks (text, per-platform overrides, media, platforms). A new revision is
  written only when one of those changes, never for time moves or status
  changes. Approval is bound to a revision (UnifiedPost.approved_revision).
- PostApprovalEvent: an append-only log of what happened to a post and who
  did it (created, edited, submitted, approved, changes requested, rejected,
  approval reset, rescheduled, publish blocked, published, publish failed).
  Rows can't be updated through the ORM; there is no update/delete API.

The signal receivers at the bottom keep both up to date for every write
path; the logic lives in post_audit.py.
"""
from django.contrib.auth.models import User
from django.db import models
from django.db.models.signals import post_save, pre_save
from django.dispatch import receiver


REVISION_SOURCES = [
    ('composer', 'Composer'),
    ('calendar', 'Calendar'),
    ('ai',       'AI drafts'),
    ('approval', 'Edited while approving'),
    ('legacy',   'Before version history'),
    ('system',   'System'),
]


class PostRevision(models.Model):
    """One version of a UnifiedPost's content."""
    unified_post       = models.ForeignKey('social_stats.UnifiedPost', on_delete=models.CASCADE,
                                           related_name='revisions')
    client             = models.ForeignKey('social_stats.Client', on_delete=models.CASCADE,
                                           related_name='post_revisions')
    number             = models.PositiveIntegerField()
    title              = models.CharField(max_length=200, blank=True)
    content            = models.TextField(blank=True)
    platform_overrides = models.JSONField(default=dict, blank=True)
    media_urls         = models.JSONField(default=list, blank=True)
    media_type         = models.CharField(max_length=20, blank=True)
    target_platforms   = models.JSONField(default=list, blank=True)
    content_hash       = models.CharField(max_length=64, db_index=True)
    created_by         = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True,
                                           related_name='+')
    source             = models.CharField(max_length=20, choices=REVISION_SOURCES, default='system')
    created_at         = models.DateTimeField()

    class Meta:
        app_label = 'social_stats'
        ordering = ['unified_post', 'number']
        constraints = [
            models.UniqueConstraint(fields=['unified_post', 'number'], name='uniq_post_revision_number'),
        ]

    def __str__(self):
        return f'post {self.unified_post_id} v{self.number}'


APPROVAL_EVENT_KINDS = [
    ('created',           'Created'),
    ('edited',            'Edited'),
    ('submitted',         'Sent for approval'),
    ('approved',          'Approved'),
    ('changes_requested', 'Changes requested'),
    ('rejected',          'Rejected'),
    ('approval_reset',    'Approval reset by an edit'),
    ('rescheduled',       'Rescheduled'),
    ('publish_blocked',   'Publishing blocked'),
    ('published',         'Published'),
    ('publish_failed',    'Publishing failed'),
]

APPROVAL_EVENT_CHANNELS = [
    ('team',       'Team'),
    ('share_link', 'Share link'),
    ('agency',     'Agency request'),
    ('system',     'System'),
]

# Events that decide the approval state.
DECISION_KINDS = ('submitted', 'approved', 'changes_requested', 'rejected', 'approval_reset')


class PostApprovalEvent(models.Model):
    """Append-only: one thing that happened to a post."""
    client       = models.ForeignKey('social_stats.Client', on_delete=models.CASCADE,
                                     related_name='post_approval_events')
    unified_post = models.ForeignKey('social_stats.UnifiedPost', on_delete=models.CASCADE,
                                     related_name='approval_events')
    revision     = models.ForeignKey(PostRevision, on_delete=models.SET_NULL, null=True, blank=True,
                                     related_name='events')
    kind         = models.CharField(max_length=24, choices=APPROVAL_EVENT_KINDS)
    channel      = models.CharField(max_length=12, choices=APPROVAL_EVENT_CHANNELS, default='system')
    actor        = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True,
                                     related_name='+')
    # Kept even if the user is deleted, and the only name for share-link replies.
    actor_name   = models.CharField(max_length=150, blank=True)
    share_link   = models.ForeignKey('social_stats.CalendarShareLink', on_delete=models.SET_NULL,
                                     null=True, blank=True, related_name='+')
    platform     = models.CharField(max_length=30, blank=True)
    note         = models.TextField(blank=True)
    metadata     = models.JSONField(default=dict, blank=True)
    created_at   = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        app_label = 'social_stats'
        ordering = ['created_at', 'id']
        indexes = [
            models.Index(fields=['unified_post', 'created_at']),
            models.Index(fields=['client', 'created_at']),
            models.Index(fields=['client', 'kind']),
        ]

    def save(self, *args, **kwargs):
        if self.pk is not None:
            raise ValueError('Approval events are append-only and cannot be changed.')
        super().save(*args, **kwargs)

    def __str__(self):
        return f'post {self.unified_post_id} {self.kind}'


# ── Keep revisions and events in step with every write path ─────────────────
@receiver(pre_save, sender='social_stats.UnifiedPost')
def _post_pre_save(sender, instance, raw=False, update_fields=None, **kwargs):
    if raw:
        return
    from .post_audit import capture_previous
    capture_previous(instance, update_fields)


@receiver(post_save, sender='social_stats.UnifiedPost')
def _post_post_save(sender, instance, created, raw=False, update_fields=None, **kwargs):
    if raw:
        return
    from .post_audit import after_post_save
    after_post_save(instance, created, update_fields)
