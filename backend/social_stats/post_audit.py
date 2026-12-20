# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Approval audit trail: post versions, approval bound to a version, and an
append-only event log (models in post_audit_models.py).

Rules
- A new version (PostRevision) is written whenever what the audience sees
  changes: text, per-platform overrides, media, media type or platforms.
- An approval names the version it approved. It counts only while that is
  still the latest version and its content hash matches the post.
- Editing after approval records `approval_reset`; in a workspace that
  requires approval a scheduled / queued post goes back to pending_approval.
- `publish_allowed()` is checked again by the publish tasks, so a post can't
  go out in a form nobody approved even if a write skipped the signals.

Who did something comes from a request-scoped context: DRF views mix in
AuditActorMixin; other callers use `with audit_actor(...)`. Without one the
actor is "System".
"""
from __future__ import annotations

import hashlib
import json
import logging
from contextlib import contextmanager
from contextvars import ContextVar

from django.db import IntegrityError, transaction
from django.db.models import Max
from django.utils import timezone

logger = logging.getLogger(__name__)

# What the audience sees. A change to any of these is a new version.
HASH_FIELDS = ('content', 'platform_overrides', 'media_urls', 'media_type', 'target_platforms')
SNAPSHOT_FIELDS = HASH_FIELDS + ('title',)
_TRACKED = set(SNAPSHOT_FIELDS) | {'status', 'scheduled_at'}

APPROVAL_STATES = ('approved', 'approved_outdated', 'changes_requested', 'pending',
                   'rejected', 'not_approved', 'none')


class StaleRevision(Exception):
    """The post changed since the approver loaded it."""

    def __init__(self, current: int):
        super().__init__(f'The post is now at version {current}.')
        self.current = current


# ── Who is acting ────────────────────────────────────────────────────────────
_actor: ContextVar = ContextVar('post_audit_actor', default=None)


def display_name(user) -> str:
    if user is None:
        return ''
    full = (user.get_full_name() or '').strip() if hasattr(user, 'get_full_name') else ''
    return full or getattr(user, 'username', '') or ''


@contextmanager
def audit_actor(user=None, *, channel: str = 'team', source: str = 'composer', name: str = ''):
    """Attribute writes inside the block to `user` (or `name` for share-link
    customers) through `channel`."""
    token = _actor.set({
        'user': user if (user is not None and getattr(user, 'is_authenticated', False)) else None,
        'channel': channel, 'source': source,
        'name': (name or display_name(user))[:150],
    })
    try:
        yield
    finally:
        _actor.reset(token)


def current_actor() -> dict:
    return _actor.get() or {'user': None, 'channel': 'system', 'source': 'system', 'name': ''}


class AuditActorMixin:
    """DRF view mixin: writes during the request are attributed to the
    signed-in user. Set `audit_source` per view ('composer', 'calendar', 'ai')."""
    audit_source = 'composer'

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        user = getattr(request, 'user', None)
        self._audit_token = _actor.set({
            'user': user if (user is not None and user.is_authenticated) else None,
            'channel': 'team', 'source': self.audit_source,
            'name': display_name(user)[:150] if user is not None and user.is_authenticated else '',
        })

    def finalize_response(self, request, response, *args, **kwargs):
        token = getattr(self, '_audit_token', None)
        if token is not None:
            _actor.reset(token)
            self._audit_token = None
        return super().finalize_response(request, response, *args, **kwargs)


# ── Hashing and versions ─────────────────────────────────────────────────────
def _snapshot(source) -> dict:
    get = source.get if isinstance(source, dict) else (lambda k, d=None: getattr(source, k, d))
    return {
        'title': get('title') or '',
        'content': get('content') or '',
        'platform_overrides': get('platform_overrides') or {},
        'media_urls': list(get('media_urls') or []),
        'media_type': get('media_type') or '',
        'target_platforms': list(get('target_platforms') or []),
    }


def content_hash(source) -> str:
    snap = _snapshot(source)
    payload = {k: snap[k] for k in HASH_FIELDS}
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(',', ':'), default=str)
    return hashlib.sha256(raw.encode('utf-8')).hexdigest()


def _write_revision(post_id: int, client_id: int, source, *, created_by=None, origin='system',
                    created_at=None):
    """Append the next version for a post. Returns the PostRevision."""
    from .post_audit_models import PostRevision

    snap = _snapshot(source)
    for _attempt in range(3):
        try:
            with transaction.atomic():
                last = (PostRevision.objects.filter(unified_post_id=post_id)
                        .aggregate(n=Max('number'))['n']) or 0
                return PostRevision.objects.create(
                    unified_post_id=post_id, client_id=client_id, number=last + 1,
                    title=snap['title'][:200], content=snap['content'],
                    platform_overrides=snap['platform_overrides'], media_urls=snap['media_urls'],
                    media_type=snap['media_type'][:20], target_platforms=snap['target_platforms'],
                    content_hash=content_hash(source), created_by=created_by, source=origin,
                    created_at=created_at or timezone.now(),
                )
        except IntegrityError:   # two writers raced for the same number; try again
            continue
    raise RuntimeError('Could not write a post version')


def _set_post_fields(post, **fields):
    """Update the row without firing the signals again, and mirror on `post`."""
    from .models import UnifiedPost
    UnifiedPost.objects.filter(pk=post.pk).update(**fields)
    for key, value in fields.items():
        setattr(post, key, value)


def ensure_initial_revision(post):
    """Posts written before version history get version 1 the first time
    they are read or approved. A legacy approval is attached to it."""
    if post.revision_number:
        return
    from .post_audit_models import PostRevision
    rev = PostRevision.objects.filter(unified_post_id=post.pk).order_by('-number').first()
    if rev is None:
        rev = _write_revision(post.pk, post.client_id, post, created_by=post.created_by,
                              origin='legacy', created_at=post.updated_at or post.created_at)
    fields = {'revision_number': rev.number}
    if (post.approved_by_id or post.approved_at) and not post.approved_revision_id:
        fields['approved_revision'] = rev
    _set_post_fields(post, **fields)


def current_revision(post):
    from .post_audit_models import PostRevision
    ensure_initial_revision(post)
    return PostRevision.objects.filter(unified_post_id=post.pk, number=post.revision_number).first()


# ── Events ───────────────────────────────────────────────────────────────────
def record_event(post, kind: str, *, revision=None, platform: str = '', note: str = '',
                 metadata: dict | None = None, actor=None, channel: str | None = None,
                 name: str | None = None, share_link=None):
    """Append one event. Never raises: the action it describes already happened."""
    from .post_audit_models import PostApprovalEvent
    ctx = current_actor()
    if actor is None and channel is None:
        actor = ctx['user']
    if channel is None:
        channel = ctx['channel']
    if name is None:
        name = display_name(actor) if actor is not None else ctx['name']
    try:
        return PostApprovalEvent.objects.create(
            client_id=post.client_id, unified_post_id=post.pk, revision=revision, kind=kind,
            channel=channel, actor=actor, actor_name=(name or '')[:150], share_link=share_link,
            platform=(platform or '')[:30], note=(note or '')[:2000], metadata=metadata or {},
        )
    except Exception:
        logger.exception('post audit: could not record %s for post %s', kind, post.pk)
        return None


def _notify_approvers(post):
    try:
        from .notification_watchers import notify_approver_for_post
        notify_approver_for_post.delay(post.id)
    except Exception:   # notifications are best-effort
        logger.exception('post audit: could not notify approvers for post %s', post.pk)


# ── Signal handlers (wired in post_audit_models.py) ─────────────────────────
def capture_previous(instance, update_fields):
    if update_fields is not None and not (set(update_fields) & _TRACKED):
        instance._audit_prev = None
        return
    if instance.pk is None:
        instance._audit_prev = {'_new': True}
        return
    from .models import UnifiedPost
    instance._audit_prev = (UnifiedPost.objects.filter(pk=instance.pk)
                            .values(*SNAPSHOT_FIELDS, 'status', 'scheduled_at', 'revision_number',
                                    'approved_revision_id', 'approved_by_id', 'approved_at',
                                    'created_by_id', 'created_at', 'updated_at')
                            .first())


def after_post_save(instance, created, update_fields):
    prev = instance.__dict__.pop('_audit_prev', None)
    if not created and not prev:
        return
    try:
        _after_post_save(instance, created, prev or {}, update_fields)
    except Exception:
        logger.exception('post audit: bookkeeping failed for post %s', instance.pk)


def _after_post_save(post, created, prev, update_fields):
    ctx = current_actor()
    if created:
        rev = _write_revision(post.pk, post.client_id, post,
                              created_by=ctx['user'] or post.created_by, origin=ctx['source'])
        _set_post_fields(post, revision_number=rev.number)
        record_event(post, 'created', revision=rev)
        if post.status == 'pending_approval':
            record_event(post, 'submitted', revision=rev)
        return

    rev_no = prev.get('revision_number') or 0
    if rev_no == 0:
        # First write since version history existed: keep what it looked like.
        legacy = _write_revision(post.pk, post.client_id, prev, created_by=None, origin='legacy',
                                 created_at=prev.get('updated_at') or prev.get('created_at'))
        fields = {'revision_number': legacy.number}
        if (prev.get('approved_by_id') or prev.get('approved_at')) and not prev.get('approved_revision_id'):
            fields['approved_revision'] = legacy
        _set_post_fields(post, **fields)
        rev_no = legacy.number

    resubmitted = False
    content_changed = content_hash(post) != content_hash(prev) or \
        (prev.get('title') or '') != (post.title or '')
    audience_changed = content_hash(post) != content_hash(prev)
    if content_changed:
        rev = _write_revision(post.pk, post.client_id, post, created_by=ctx['user'], origin=ctx['source'])
        _set_post_fields(post, revision_number=rev.number)
        record_event(post, 'edited', revision=rev,
                     metadata={'from': rev_no, 'title_only': not audience_changed})
        approved_id = post.approved_revision_id
        if audience_changed and approved_id:
            from .post_audit_models import PostRevision
            approved_no = (PostRevision.objects.filter(pk=approved_id)
                           .values_list('number', flat=True).first())
            if approved_no == rev_no:   # it was current until this edit
                record_event(post, 'approval_reset', revision=rev,
                             note=f'Edited after version {approved_no} was approved.',
                             metadata={'approved_version': approved_no})
                if post.client.requires_approval and post.status in ('scheduled', 'queued'):
                    _set_post_fields(post, status='pending_approval')
                    record_event(post, 'submitted', revision=rev, actor=None, channel='system',
                                 name='', note='Needs approval again after the edit.')
                    resubmitted = True
                    _notify_approvers(post)
        elif not audience_changed and approved_id:
            # A title is internal; keep the approval pointing at the new version.
            from .post_audit_models import PostRevision
            approved_no = (PostRevision.objects.filter(pk=approved_id)
                           .values_list('number', flat=True).first())
            if approved_no == rev_no:
                _set_post_fields(post, approved_revision=rev)

    old_status = prev.get('status')
    if post.status == 'pending_approval' and old_status != 'pending_approval' and not resubmitted:
        record_event(post, 'submitted', revision=current_revision_quick(post))

    old_at, new_at = prev.get('scheduled_at'), post.scheduled_at
    if old_at != new_at and new_at is not None and post.status in ('draft', 'scheduled', 'pending_approval') \
            and old_status not in ('queued', 'publishing'):
        record_event(post, 'rescheduled', revision=current_revision_quick(post),
                     metadata={'from': old_at.isoformat() if old_at else None, 'to': new_at.isoformat()})


def current_revision_quick(post):
    from .post_audit_models import PostRevision
    if not post.revision_number:
        return None
    return PostRevision.objects.filter(unified_post_id=post.pk, number=post.revision_number).first()


# ── Approval ─────────────────────────────────────────────────────────────────
def approval_is_current(post) -> bool:
    """True when the approved version is the latest one and the post's
    content still matches it byte for byte."""
    if post.approved_revision_id:
        from .post_audit_models import PostRevision
        rev = PostRevision.objects.filter(pk=post.approved_revision_id).values('number', 'content_hash').first()
        if not rev:
            return False
        if post.revision_number and rev['number'] != post.revision_number:
            return False
        return rev['content_hash'] == content_hash(post)
    # Approved before version history and not written since.
    return bool(post.approved_by_id or post.approved_at) and not post.revision_number


def publish_allowed(post) -> bool:
    return not post.client.requires_approval or approval_is_current(post)


def block_publish(post, *, platform: str = ''):
    """Stop a publish that lacks a current approval and send it back."""
    had_approval = bool(post.approved_revision_id or post.approved_by_id or post.approved_at)
    _set_post_fields(post, status='pending_approval')
    record_event(post, 'publish_blocked' if had_approval else 'submitted',
                 revision=current_revision_quick(post), actor=None, channel='system', name='',
                 platform=platform,
                 note=('Not published: the post changed after it was approved.' if had_approval
                       else 'Needs approval before publishing.'))
    _notify_approvers(post)


def check_expected_revision(post, expected):
    """Raise StaleRevision when the caller saw an older version."""
    ensure_initial_revision(post)
    if expected in (None, ''):
        return
    try:
        expected = int(expected)
    except (TypeError, ValueError):
        raise StaleRevision(post.revision_number)
    if expected != post.revision_number:
        raise StaleRevision(post.revision_number)


def mark_approved(post, *, actor=None, channel: str = 'team', name: str = '', note: str = '',
                  share_link=None, expected_revision=None):
    """Record an approval of the post's current version."""
    check_expected_revision(post, expected_revision)
    rev = current_revision(post)
    now = timezone.now()
    post.approved_revision = rev
    post.approved_at = now
    post.approved_by = actor if actor is not None else None
    post.save(update_fields=['approved_revision', 'approved_by', 'approved_at', 'updated_at'])
    record_event(post, 'approved', revision=rev, actor=actor, channel=channel,
                 name=name or display_name(actor), note=note, share_link=share_link,
                 metadata={'self_approved': bool(actor is not None and actor.pk == post.created_by_id)})
    return rev


def clear_approval(post):
    if post.approved_revision_id or post.approved_by_id or post.approved_at:
        post.approved_revision = None
        post.approved_by = None
        post.approved_at = None
        post.save(update_fields=['approved_revision', 'approved_by', 'approved_at', 'updated_at'])


# ── Approval state for lists (feed, tracker) ────────────────────────────────
def approval_state(*, status: str, requires_approval: bool, revision_number: int,
                   approved_number, legacy_approved: bool, last_decision: str | None) -> str:
    if status == 'cancelled' and last_decision == 'rejected':
        return 'rejected'
    if approved_number:
        if not revision_number or approved_number == revision_number:
            return 'approved'
        return 'approved_outdated'
    if legacy_approved and not revision_number:
        return 'approved'
    if last_decision == 'changes_requested' and status not in ('published', 'partial', 'cancelled'):
        return 'changes_requested'
    if status == 'pending_approval':
        return 'pending'
    if requires_approval and status in ('draft', 'scheduled', 'failed'):
        return 'not_approved'
    return 'none'


def state_for_post(post, last_decision: str | None = None) -> str:
    from .post_audit_models import DECISION_KINDS, PostApprovalEvent, PostRevision
    if last_decision is None:
        last_decision = (PostApprovalEvent.objects.filter(unified_post_id=post.pk, kind__in=DECISION_KINDS)
                         .order_by('-created_at', '-id').values_list('kind', flat=True).first())
    approved_number = None
    if post.approved_revision_id:
        approved_number = (PostRevision.objects.filter(pk=post.approved_revision_id)
                           .values_list('number', flat=True).first())
    return approval_state(status=post.status, requires_approval=post.client.requires_approval,
                          revision_number=post.revision_number, approved_number=approved_number,
                          legacy_approved=bool(post.approved_by_id or post.approved_at),
                          last_decision=last_decision)


def annotate_approval(qs):
    """Add `audit_last_decision` and `audit_approved_number` to a UnifiedPost
    queryset so `state_from_annotations` needs no extra queries."""
    from django.db.models import F, OuterRef, Subquery
    from .post_audit_models import DECISION_KINDS, PostApprovalEvent
    last = (PostApprovalEvent.objects.filter(unified_post=OuterRef('pk'), kind__in=DECISION_KINDS)
            .order_by('-created_at', '-id'))
    return qs.annotate(audit_last_decision=Subquery(last.values('kind')[:1]),
                       audit_approved_number=F('approved_revision__number'))


def state_from_annotations(post, requires_approval: bool) -> str:
    return approval_state(status=post.status, requires_approval=requires_approval,
                          revision_number=post.revision_number,
                          approved_number=getattr(post, 'audit_approved_number', None),
                          legacy_approved=bool(post.approved_by_id or post.approved_at),
                          last_decision=getattr(post, 'audit_last_decision', None))
