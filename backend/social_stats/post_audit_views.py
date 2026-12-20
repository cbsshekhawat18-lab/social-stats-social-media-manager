# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Approval audit trail — read side.

    GET /api/composer/posts/<id>/history/   (composer_views.history → post_history)
    GET /api/approvals/tracker/?client_id=  what waits for approval, what was
                                            sent back, what changed after
                                            approval, what needs attention,
                                            what went live recently
    GET /api/approvals/audit-export/?client_id=&start=&end=
                                            the event log as CSV (≤ 92 days)

Everything is scoped like the calendar: a user only sees the workspaces they
may read (calendar_planner_views.scope_client_ids).
"""
from __future__ import annotations

import csv
from datetime import datetime, time, timedelta

from django.db.models import OuterRef, Prefetch, Q, Subquery
from django.http import HttpResponse
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .calendar_feed import platform_label, workspace_tz
from .calendar_planner_views import scope_client_ids, single_client
from .post_audit import annotate_approval, approval_is_current, audit_actor, current_revision_quick, \
    display_name, ensure_initial_revision, record_event, state_for_post, state_from_annotations

EVENT_LABELS = {
    'created': 'Created', 'edited': 'Edited', 'submitted': 'Sent for approval',
    'approved': 'Approved', 'changes_requested': 'Changes requested', 'rejected': 'Rejected',
    'approval_reset': 'Approval reset by an edit', 'rescheduled': 'Rescheduled',
    'publish_blocked': 'Publishing blocked', 'published': 'Published',
    'publish_failed': 'Publishing failed',
}
CHANNEL_LABELS = {'team': 'Team', 'share_link': 'Share link', 'agency': 'Agency request',
                  'system': 'System'}
SAFE_METADATA = ('from', 'to', 'url', 'code', 'approved_version', 'self_approved', 'title_only')
OVERDUE_AFTER = timedelta(minutes=15)
STUCK_AFTER = timedelta(minutes=30)
RECENT_LIVE = timedelta(days=7)
TRACKER_LIMIT = 1000
EXPORT_MAX_DAYS = 92
EXPORT_MAX_ROWS = 50000


def _iso(dt):
    return dt.isoformat() if dt else None


def _actor_label(ev) -> str:
    if ev.actor_name:
        return ev.actor_name
    if ev.actor_id:
        return display_name(ev.actor)
    return 'Customer' if ev.channel == 'share_link' else 'System'


def event_json(ev) -> dict:
    meta = {k: v for k, v in (ev.metadata or {}).items() if k in SAFE_METADATA}
    return {
        'id': ev.id,
        'kind': ev.kind,
        'label': EVENT_LABELS.get(ev.kind, ev.kind),
        'channel': ev.channel,
        'channel_label': CHANNEL_LABELS.get(ev.channel, ev.channel),
        'actor': _actor_label(ev),
        'actor_id': ev.actor_id,
        'revision': ev.revision.number if ev.revision_id else None,
        'platform': ev.platform,
        'platform_label': platform_label(ev.platform) if ev.platform else '',
        'note': ev.note,
        'metadata': meta,
        'share_link': ev.share_link.label if ev.share_link_id and ev.share_link else '',
        'created_at': _iso(ev.created_at),
    }


def _platform_rows(post, events) -> list:
    logs = {lg.platform: lg for lg in post.publish_logs.all()}
    went_out = {}
    for ev in events:
        if ev.kind == 'published' and ev.platform:
            went_out[ev.platform] = ev.revision.number if ev.revision_id else None
    rows = []
    for platform in (post.target_platforms or []):
        log = logs.get(platform)
        raw = log.status if log else ''
        state = {'success': 'live', 'failed': 'failed', 'publishing': 'publishing',
                 'pending': 'waiting', 'skipped': 'skipped'}.get(raw, 'not_started')
        if state == 'not_started' and post.status in ('scheduled', 'queued', 'pending_approval'):
            state = 'waiting'
        rows.append({
            'platform': platform,
            'label': platform_label(platform),
            'state': state,
            'url': (log.platform_url if log else '') or '',
            'error': (log.error_message[:300] if log and raw == 'failed' else ''),
            'completed_at': _iso(log.completed_at) if log else None,
            'revision': went_out.get(platform),
        })
    return rows


def post_history(post) -> dict:
    """Everything the History tab shows, for one post the caller may see."""
    from .post_audit_models import DECISION_KINDS, PostApprovalEvent, PostRevision

    ensure_initial_revision(post)
    revisions = list(PostRevision.objects.filter(unified_post=post).select_related('created_by')
                     .order_by('number'))
    events = list(PostApprovalEvent.objects.filter(unified_post=post)
                  .select_related('revision', 'actor', 'share_link').order_by('created_at', 'id'))
    last_decision = next((e.kind for e in reversed(events) if e.kind in DECISION_KINDS), None)
    state = state_for_post(post, last_decision)
    approved_rev = next((r for r in revisions if r.id == post.approved_revision_id), None)
    approved_ev = None
    if approved_rev is not None:
        approved_ev = next((e for e in reversed(events)
                            if e.kind == 'approved' and e.revision_id == approved_rev.id), None)
    return {
        'post_id': post.id,
        'status': post.status,
        'revision': post.revision_number,
        'approval': {
            'state': state,
            'requires_approval': bool(post.client.requires_approval),
            'approved_revision': approved_rev.number if approved_rev else None,
            'approved_by': (_actor_label(approved_ev) if approved_ev
                            else display_name(post.approved_by) if post.approved_by_id else ''),
            'approved_at': _iso(approved_ev.created_at if approved_ev else post.approved_at),
            'approved_via': approved_ev.channel if approved_ev else '',
            'self_approved': bool(approved_ev and (approved_ev.metadata or {}).get('self_approved')),
            'note': approved_ev.note if approved_ev else '',
        },
        'revisions': [{
            'number': r.number,
            'title': r.title,
            'content': r.content,
            'platform_overrides': r.platform_overrides,
            'media_urls': r.media_urls,
            'media_type': r.media_type,
            'target_platforms': r.target_platforms,
            'created_by': display_name(r.created_by) if r.created_by_id else '',
            'source': r.source,
            'created_at': _iso(r.created_at),
        } for r in revisions],
        'events': [event_json(e) for e in events],
        'platforms': _platform_rows(post, events),
    }


# ═════════════════════════════════════════════════════════════════════════════
# Tracker
# ═════════════════════════════════════════════════════════════════════════════

def _latest(kind_filter, field):
    from .post_audit_models import PostApprovalEvent
    return Subquery(PostApprovalEvent.objects.filter(kind_filter, unified_post=OuterRef('pk'))
                    .order_by('-created_at', '-id').values(field)[:1])


class ApprovalTrackerView(APIView):
    """Posts that need someone: waiting for approval, sent back, changed
    after approval, failing or late; plus what went live this week."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from .models import PlatformPublishLog, UnifiedPost
        from .post_audit_models import DECISION_KINDS

        ids, err = scope_client_ids(request, request.query_params.get('client_id'))
        if err is not None:
            return err
        now = timezone.now()
        decision = Q(kind__in=DECISION_KINDS)
        submitted = Q(kind='submitted')
        qs = UnifiedPost.objects.all() if ids is None else UnifiedPost.objects.filter(client_id__in=ids)
        qs = (qs.filter(Q(status__in=('draft', 'pending_approval', 'scheduled', 'queued', 'publishing',
                                      'failed', 'partial'))
                        | Q(status='published', published_at__gte=now - RECENT_LIVE))
              .select_related('client', 'created_by')
              .prefetch_related(Prefetch('publish_logs', queryset=PlatformPublishLog.objects.all()))
              .annotate(audit_decision_note=_latest(decision, 'note'),
                        audit_decision_actor=_latest(decision, 'actor_name'),
                        audit_decision_channel=_latest(decision, 'channel'),
                        audit_decision_at=_latest(decision, 'created_at'),
                        audit_submitted_at=_latest(submitted, 'created_at'),
                        audit_submitted_by=_latest(submitted, 'actor_name'))
              .order_by('scheduled_at', 'id'))
        qs = annotate_approval(qs)

        groups = {k: [] for k in ('needs_attention', 'approved_outdated', 'changes_requested',
                                  'waiting', 'recently_live')}
        for post in qs[:TRACKER_LIMIT]:
            state = state_from_annotations(post, post.client.requires_approval)
            logs = list(post.publish_logs.all())
            failed = [lg for lg in logs if lg.status == 'failed']
            overdue = (post.status in ('scheduled', 'queued') and post.scheduled_at is not None
                       and post.scheduled_at < now - OVERDUE_AFTER)
            last_try = max((lg.attempted_at for lg in logs if lg.attempted_at), default=None)
            stuck = post.status == 'publishing' and (last_try or post.updated_at) < now - STUCK_AFTER
            problems = [{'platform': lg.platform, 'label': platform_label(lg.platform),
                         'problem': 'failed', 'error': lg.error_message[:200]} for lg in failed]
            if overdue:
                problems.append({'platform': '', 'label': '', 'problem': 'overdue', 'error': ''})
            if stuck:
                problems.append({'platform': '', 'label': '', 'problem': 'stuck', 'error': ''})

            if problems and post.status not in ('published',):
                group = 'needs_attention'
            elif state == 'approved_outdated' and post.status not in ('published', 'partial'):
                group = 'approved_outdated'
            elif state == 'changes_requested':
                group = 'changes_requested'
            elif post.status == 'pending_approval':
                group = 'waiting'
            elif post.status == 'published':
                group = 'recently_live'
            else:
                continue
            groups[group].append(self._entry(post, state, logs, problems, now))

        groups['recently_live'].sort(key=lambda e: e['published_at'] or '', reverse=True)
        groups['waiting'].sort(key=lambda e: e['submitted_at'] or e['scheduled_at'] or '')
        return Response({
            'generated_at': now.isoformat(),
            'groups': groups,
            'counts': {k: len(v) for k, v in groups.items()},
        })

    @staticmethod
    def _entry(post, state, logs, problems, now) -> dict:
        by_platform = {lg.platform: lg for lg in logs}
        submitted_at = post.audit_submitted_at
        return {
            'id': post.id,
            'client': {'id': post.client_id, 'name': post.client.company or post.client.name},
            'title': post.title or '',
            'text_preview': (post.content or '')[:160],
            'status': post.status,
            'approval_state': state,
            'revision': post.revision_number,
            'approved_revision': post.audit_approved_number,
            'scheduled_at': _iso(post.scheduled_at),
            'published_at': _iso(post.published_at),
            'created_by': display_name(post.created_by) if post.created_by_id else '',
            'submitted_at': _iso(submitted_at),
            'submitted_by': post.audit_submitted_by or '',
            'waiting_hours': (round((now - submitted_at).total_seconds() / 3600, 1)
                              if submitted_at and post.status == 'pending_approval' else None),
            'last_decision': ({
                'actor': post.audit_decision_actor or ('Customer' if post.audit_decision_channel == 'share_link'
                                                       else 'System'),
                'channel': post.audit_decision_channel,
                'note': post.audit_decision_note or '',
                'at': _iso(post.audit_decision_at),
            } if post.audit_decision_at else None),
            'platforms': [{
                'platform': p,
                'label': platform_label(p),
                'state': {'success': 'live', 'failed': 'failed', 'publishing': 'publishing',
                          'pending': 'waiting'}.get(getattr(by_platform.get(p), 'status', ''), 'not_started'),
                'url': getattr(by_platform.get(p), 'platform_url', '') or '',
            } for p in (post.target_platforms or [])],
            'problems': problems,
        }


# ═════════════════════════════════════════════════════════════════════════════
# CSV export
# ═════════════════════════════════════════════════════════════════════════════

_FORMULA_START = ('=', '+', '-', '@', '\t', '\r')


def can_change_approval_setting(user, client) -> bool:
    """The workspace's owner, admins and assigned staff. An agency can't switch
    off its customer's approval requirement."""
    profile = getattr(user, 'profile', None)
    if profile is None:
        return False
    if profile.role in ('superadmin', 'staff'):
        return True   # single_client already limited staff to assigned workspaces
    return profile.role == 'client' and profile.client_id == client.id


class ApprovalSettingsView(APIView):
    """GET/PUT /api/approvals/settings/?client_id= — does this workspace need
    approval before a post publishes?

    Turning it on moves the workspace's scheduled posts that have no current
    approval to "waiting for approval", so they show up for review now rather
    than being stopped at publish time. Turning it off leaves waiting posts
    where they are. Each change is written to the activity log."""
    permission_classes = [IsAuthenticated]

    def _state(self, request, client, moved=0):
        return {'client_id': client.id, 'requires_approval': bool(client.requires_approval),
                'can_change': can_change_approval_setting(request.user, client), 'moved_to_waiting': moved}

    def get(self, request):
        client, err = single_client(request, request.query_params.get('client_id'))
        if err is not None:
            return err
        return Response(self._state(request, client))

    def put(self, request):
        from .activity_logger import log_activity_for_request
        from .models import UnifiedPost

        client, err = single_client(request, request.data.get('client_id') or request.query_params.get('client_id'))
        if err is not None:
            return err
        if 'requires_approval' not in request.data:
            return Response({'error': 'requires_approval is required.'}, status=400)
        if not can_change_approval_setting(request.user, client):
            return Response({'error': 'Only the workspace owner or an admin can change this.'}, status=403)
        value = request.data.get('requires_approval')
        value = value if isinstance(value, bool) else str(value).lower() in ('1', 'true', 'yes', 'on')
        moved = 0
        if value != bool(client.requires_approval):
            client.requires_approval = value
            client.save(update_fields=['requires_approval'])
            if value:
                with audit_actor(request.user, source='system'):
                    for post in (UnifiedPost.objects.filter(client=client, status='scheduled')
                                 .select_related('client', 'approved_revision').iterator()):
                        if approval_is_current(post):
                            continue
                        UnifiedPost.objects.filter(pk=post.pk, status='scheduled').update(status='pending_approval')
                        record_event(post, 'submitted', revision=current_revision_quick(post),
                                     actor=None, channel='system', name='',
                                     note='Approval was turned on for this workspace.')
                        moved += 1
            log_activity_for_request(
                request, client, action_type='approval_setting_changed',
                description=f'Approval before publishing turned {"on" if value else "off"}',
                target_object_type='Client', target_object_id=client.id,
                metadata={'requires_approval': value, 'moved_to_waiting': moved},
            )
        return Response(self._state(request, client, moved))


def csv_safe(value) -> str:
    """Stop spreadsheet apps from running a cell as a formula."""
    text = '' if value is None else str(value)
    return "'" + text if text.startswith(_FORMULA_START) else text


class ApprovalAuditExportView(APIView):
    """The approval event log as CSV, for compliance reviews."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from .models import Client
        from .post_audit_models import PostApprovalEvent

        ids, err = scope_client_ids(request, request.query_params.get('client_id'))
        if err is not None:
            return err
        tz = workspace_tz(Client.objects.filter(id=ids[0]).first()) if ids and len(ids) == 1 else workspace_tz()
        today = timezone.now().astimezone(tz).date()
        start_raw, end_raw = request.query_params.get('start'), request.query_params.get('end')
        try:
            start = parse_date(start_raw) if start_raw else today - timedelta(days=29)
            end = parse_date(end_raw) if end_raw else today
        except ValueError:
            start = end = None
        if start is None or end is None:
            return Response({'error': 'start and end must be dates (YYYY-MM-DD).'}, status=400)
        if end < start or (end - start).days >= EXPORT_MAX_DAYS:
            return Response({'error': f'The range must be 1 to {EXPORT_MAX_DAYS} days.',
                             'max_days': EXPORT_MAX_DAYS}, status=400)
        since = datetime.combine(start, time.min, tzinfo=tz)
        until = datetime.combine(end + timedelta(days=1), time.min, tzinfo=tz)

        qs = PostApprovalEvent.objects.filter(created_at__gte=since, created_at__lt=until)
        if ids is not None:
            qs = qs.filter(client_id__in=ids)
        qs = (qs.select_related('client', 'unified_post', 'revision', 'actor', 'share_link')
              .order_by('created_at', 'id'))

        response = HttpResponse(content_type='text/csv; charset=utf-8')
        response['Content-Disposition'] = (
            f'attachment; filename="approval-audit-{start:%Y%m%d}-{end:%Y%m%d}.csv"')
        response.write('\ufeff')   # so spreadsheet apps read UTF-8
        writer = csv.writer(response)
        writer.writerow(['time', 'workspace', 'post_id', 'post_title', 'version', 'event', 'actor',
                         'via', 'share_link', 'platform', 'note', 'link'])
        for ev in qs[:EXPORT_MAX_ROWS]:
            post = ev.unified_post
            writer.writerow([csv_safe(v) for v in (
                ev.created_at.astimezone(tz).isoformat(),
                ev.client.company or ev.client.name,
                ev.unified_post_id,
                post.title or (post.content or '')[:80],
                ev.revision.number if ev.revision_id else '',
                EVENT_LABELS.get(ev.kind, ev.kind),
                _actor_label(ev),
                CHANNEL_LABELS.get(ev.channel, ev.channel),
                ev.share_link.label if ev.share_link_id and ev.share_link else '',
                platform_label(ev.platform) if ev.platform else '',
                ev.note,
                (ev.metadata or {}).get('url', ''),
            )])
        return response
