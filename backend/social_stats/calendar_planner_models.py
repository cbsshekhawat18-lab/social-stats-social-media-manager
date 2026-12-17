# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Content calendar planner models.

  * CalendarShareLink — a read-only, revocable, expiring link a team member
    sends to a customer so they can look at planned posts and approve them or
    ask for changes without logging in. The link carries a signed token; the
    row is the source of truth for expiry and revocation.
  * PostComment — a team comment thread on a post (UnifiedPost or the older
    CalendarPost). Customer decisions made through a share link are stored
    here too, with `kind` = approve / changes_requested.
  * UserAIPreference — per-user switches for the optional AI helpers.

Imported into `social_stats.models` so Django sees them in this app.
"""
from __future__ import annotations

import uuid

from django.contrib.auth.models import User
from django.core import signing
from django.db import models
from django.utils import timezone


SHARE_TOKEN_SALT = 'social_stats.calendar_share'


class CalendarShareLink(models.Model):
    client      = models.ForeignKey('social_stats.Client', on_delete=models.CASCADE,
                                    related_name='calendar_share_links')
    key         = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    label       = models.CharField(max_length=200, blank=True)
    # What the link shows: every post between the two dates, or only the
    # listed posts when `post_refs` is set ([{"kind": "unified", "id": 3}, …]).
    start_date  = models.DateField(null=True, blank=True)
    end_date    = models.DateField(null=True, blank=True)
    post_refs   = models.JSONField(default=list, blank=True)
    allow_feedback = models.BooleanField(default=True)
    expires_at  = models.DateTimeField()
    revoked_at  = models.DateTimeField(null=True, blank=True)
    created_by  = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True,
                                    related_name='calendar_share_links')
    created_at  = models.DateTimeField(auto_now_add=True)
    view_count  = models.PositiveIntegerField(default=0)
    last_viewed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [models.Index(fields=['client', '-created_at'])]

    def __str__(self):
        return f'Share link {self.pk} for client {self.client_id}'

    # ── Token helpers ────────────────────────────────────────────────────
    @property
    def token(self) -> str:
        """Signed form of `key`. Tampered tokens fail `resolve_token`."""
        return signing.dumps(str(self.key), salt=SHARE_TOKEN_SALT, compress=True)

    @property
    def is_revoked(self) -> bool:
        return self.revoked_at is not None

    @property
    def is_expired(self) -> bool:
        return self.expires_at <= timezone.now()

    @property
    def is_usable(self) -> bool:
        return not self.is_revoked and not self.is_expired

    @classmethod
    def resolve_token(cls, token: str):
        """Return the usable link for `token`, or None (bad signature,
        unknown, revoked or expired all look the same to the caller)."""
        try:
            raw = signing.loads(token or '', salt=SHARE_TOKEN_SALT)
            key = uuid.UUID(str(raw))
        except (signing.BadSignature, ValueError, TypeError):
            return None
        link = cls.objects.select_related('client').filter(key=key).first()
        if link is None or not link.is_usable:
            return None
        return link


COMMENT_KIND_CHOICES = [
    ('comment',           'Comment'),
    ('approve',           'Approved'),
    ('changes_requested', 'Changes requested'),
]


class PostComment(models.Model):
    client        = models.ForeignKey('social_stats.Client', on_delete=models.CASCADE,
                                      related_name='post_comments')
    unified_post  = models.ForeignKey('social_stats.UnifiedPost', on_delete=models.CASCADE,
                                      null=True, blank=True, related_name='team_comments')
    calendar_post = models.ForeignKey('social_stats.CalendarPost', on_delete=models.CASCADE,
                                      null=True, blank=True, related_name='team_comments')
    author        = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True,
                                      related_name='post_comments')
    # Shown when there is no author account (a customer on a share link).
    author_name   = models.CharField(max_length=120, blank=True)
    body          = models.TextField(blank=True)
    kind          = models.CharField(max_length=20, choices=COMMENT_KIND_CHOICES, default='comment')
    share_link    = models.ForeignKey(CalendarShareLink, on_delete=models.SET_NULL,
                                      null=True, blank=True, related_name='comments')
    created_at    = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at']
        indexes = [
            models.Index(fields=['unified_post', 'created_at']),
            models.Index(fields=['calendar_post', 'created_at']),
        ]
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(unified_post__isnull=False, calendar_post__isnull=True)
                    | models.Q(unified_post__isnull=True, calendar_post__isnull=False)
                ),
                name='postcomment_exactly_one_post',
            ),
        ]

    def __str__(self):
        return f'{self.kind} on post {self.unified_post_id or self.calendar_post_id}'


class UserAIPreference(models.Model):
    user                = models.OneToOneField(User, on_delete=models.CASCADE,
                                               related_name='ai_preference')
    show_ai_suggestions = models.BooleanField(default=True)
    ai_autocomplete     = models.BooleanField(default=False)
    updated_at          = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f'AI preferences for user {self.user_id}'
