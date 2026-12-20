# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Content calendar planner endpoints.

    GET  /api/calendar/feed/?start=&end=&client_id=&platforms=&statuses=&tags=&created_by=
    GET  /api/calendar/backlog/?client_id=
    GET  /api/calendar/share-links/?client_id=      POST (create)
    POST /api/calendar/share-links/<id>/revoke/
    GET  /api/calendar/comments/?post_type=&post_id=  POST (add)
    DELETE /api/calendar/comments/<id>/
    GET  /api/public/calendar-share/<token>/           (no login, rate-limited)
    POST /api/public/calendar-share/<token>/feedback/  (no login, rate-limited)

Tenant scope: superadmin sees every workspace (or the one in ?client_id),
staff their assigned workspaces, agency members the workspaces their agency
manages, everyone else their own workspace. Asking for a workspace outside
that scope is a 403.
"""
from __future__ import annotations

from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle
from rest_framework.views import APIView

from .calendar_feed import (
    FEED_STATUSES, MAX_RANGE_DAYS, FeedError, _csv, build_backlog, build_feed,
    parse_range, workspace_tz,
)
from .tenant_mixins import TenantScopedMixin


def allowed_client_ids(request):
    """Workspace ids this user may read. None = every workspace."""
    profile = getattr(request.user, 'profile', None)
    if profile is None:
        return []
    if profile.role == 'superadmin':
        return None
    if profile.role == 'staff':
        return list(profile.assigned_clients.values_list('id', flat=True))
    helper = TenantScopedMixin()
    helper.request = request
    ids = set(helper._agency_client_ids(profile))
    if profile.client_id:
        ids.add(profile.client_id)
    return sorted(ids)


def scope_client_ids(request, requested=None):
    """(client_ids | None, error Response | None) for an optional ?client_id."""
    if getattr(request.user, 'profile', None) is None:
        return [], Response({'error': 'No profile.'}, status=403)
    allowed = allowed_client_ids(request)
    if requested in (None, ''):
        return allowed, None
    try:
        cid = int(requested)
    except (TypeError, ValueError):
        return [], Response({'error': 'client_id must be a number.'}, status=400)
    if allowed is not None and cid not in allowed:
        return [], Response({'error': 'Access denied.'}, status=403)
    return [cid], None


def single_client(request, requested=None):
    """(Client, None) when the request resolves to exactly one workspace."""
    from .models import Client

    ids, err = scope_client_ids(request, requested)
    if err is not None:
        return None, err
    if ids is None or len(ids) != 1:
        return None, Response({'error': 'client_id is required.'}, status=400)
    client = Client.objects.filter(id=ids[0]).first()
    if client is None:
        return None, Response({'error': 'Client not found.'}, status=404)
    return client, None


class CalendarFeedView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from .models import Client, PostingSchedule

        qp = request.query_params
        client_ids, err = scope_client_ids(request, qp.get('client_id'))
        if err is not None:
            return err

        client = None
        if client_ids is not None and len(client_ids) == 1:
            client = Client.objects.filter(id=client_ids[0]).only('id', 'timezone').first()
        tz = workspace_tz(client)
        try:
            start, end = parse_range(qp.get('start'), qp.get('end'), tz)
        except FeedError as exc:
            return Response({'error': str(exc), 'max_days': MAX_RANGE_DAYS}, status=400)

        statuses = [s for s in _csv(qp.get('statuses')) if s in FEED_STATUSES]
        profile = request.user.profile
        data = build_feed(
            client_ids=client_ids, start=start, end=end, tz=tz, profile=profile, request=request,
            platforms=_csv(qp.get('platforms')), statuses=statuses,
            tags=_csv(qp.get('tags')), created_by=_csv(qp.get('created_by')),
        )

        slots = []
        if client is not None and profile.role != 'client':
            slots = list(PostingSchedule.objects.filter(client=client, is_active=True)
                         .order_by('day_of_week', 'hour', 'minute')
                         .values('id', 'platform', 'day_of_week', 'hour', 'minute', 'note'))
        return Response({
            'start': start.isoformat(),
            'end': end.isoformat(),
            'timezone': str(tz.key),
            'client_id': client.id if client else None,
            'statuses': list(FEED_STATUSES),
            'slots': slots,
            **data,
        })


class CalendarChannelsView(APIView):
    """Workspaces the user can see and their connected channels, for the
    calendar sidebar (customer selector + channel list with avatars)."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from .calendar_feed import account_map, platform_label
        from .models import Client, PlatformCredential

        ids, err = scope_client_ids(request, request.query_params.get('client_id'))
        if err is not None:
            return err
        allowed = allowed_client_ids(request)
        clients = Client.objects.all() if allowed is None else Client.objects.filter(id__in=allowed)
        clients = list(clients.only('id', 'company', 'name', 'timezone', 'logo').order_by('company')[:500])
        shown = [c.id for c in clients] if ids is None else ids
        accounts = account_map(shown, request)
        creds = (PlatformCredential.objects.filter(client_id__in=shown, is_active=True)
                 .only('id', 'client_id', 'platform', 'page_name', 'channel_name', 'organization_name')
                 .order_by('client_id', 'platform'))
        channels, seen = [], set()
        for c in creds:
            key = (c.client_id, c.platform)
            if key in seen:
                continue
            seen.add(key)
            channels.append({
                'key': f'{c.client_id}:{c.platform}',
                'client_id': c.client_id,
                'platform': c.platform,
                'platform_label': platform_label(c.platform),
                'name': c.page_name or c.channel_name or c.organization_name
                        or accounts['clients'].get(c.client_id, {}).get('company') or platform_label(c.platform),
                'avatar': accounts['clients'].get(c.client_id, {}).get('logo', ''),
            })
        return Response({
            'workspaces': [{
                'id': c.id, 'name': c.company or c.name,
                'timezone': str(workspace_tz(c).key),
                'logo': accounts['clients'].get(c.id, {}).get('logo', ''),
            } for c in clients],
            'channels': channels,
        })


class CalendarBacklogView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        client_ids, err = scope_client_ids(request, request.query_params.get('client_id'))
        if err is not None:
            return err
        return Response({'items': build_backlog(client_ids=client_ids)})


# ═════════════════════════════════════════════════════════════════════════════
# Share links (read-only customer preview with Approve / Request changes)
# ═════════════════════════════════════════════════════════════════════════════
SHARE_MAX_DAYS = 90
SHARE_DEFAULT_DAYS = 14
_PUBLIC_FIELDS = ('kind', 'id', 'source', 'platform', 'platform_label', 'platforms', 'account',
                  'status', 'scheduled_at', 'published_at', 'start', 'title', 'text_preview',
                  'thumbnail', 'media_type', 'date', 'comment_count', 'revision')


class ShareViewThrottle(AnonRateThrottle):
    """Public preview: 60 page loads a minute per IP."""
    scope = 'calendar_share_view'
    rate = '60/min'


class ShareFeedbackThrottle(AnonRateThrottle):
    """Public approve / request changes: 10 a minute per IP."""
    scope = 'calendar_share_feedback'
    rate = '10/min'


def _share_link_json(link, request=None):
    return {
        'id': link.id,
        'client_id': link.client_id,
        'label': link.label,
        'start_date': link.start_date.isoformat() if link.start_date else None,
        'end_date': link.end_date.isoformat() if link.end_date else None,
        'post_refs': link.post_refs,
        'allow_feedback': link.allow_feedback,
        'expires_at': link.expires_at.isoformat(),
        'revoked_at': link.revoked_at.isoformat() if link.revoked_at else None,
        'is_active': link.is_usable,
        'view_count': link.view_count,
        'last_viewed_at': link.last_viewed_at.isoformat() if link.last_viewed_at else None,
        'created_at': link.created_at.isoformat() if link.created_at else None,
        'created_by': (link.created_by.get_full_name() or link.created_by.username) if link.created_by else '',
        'token': link.token,
        'path': f'/share/calendar/{link.token}',
    }


def _clean_post_refs(raw) -> list:
    out = []
    for ref in raw or []:
        if not isinstance(ref, dict):
            continue
        kind = ref.get('type') or ref.get('kind')
        try:
            pk = int(ref.get('id'))
        except (TypeError, ValueError):
            continue
        if kind in ('unified', 'calendar'):
            out.append({'type': kind, 'id': pk})
    return out[:200]


class CalendarShareLinkListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from .models import CalendarShareLink

        ids, err = scope_client_ids(request, request.query_params.get('client_id'))
        if err is not None:
            return err
        qs = CalendarShareLink.objects.select_related('created_by')
        if ids is not None:
            qs = qs.filter(client_id__in=ids)
        return Response({'items': [_share_link_json(link, request) for link in qs[:100]]})

    def post(self, request):
        from .models import CalendarShareLink

        client, err = single_client(request, request.data.get('client_id') or request.data.get('client'))
        if err is not None:
            return err
        data = request.data
        start = parse_date(str(data.get('start_date') or '')) if data.get('start_date') else None
        end = parse_date(str(data.get('end_date') or '')) if data.get('end_date') else None
        refs = _clean_post_refs(data.get('post_refs'))
        if not refs and not (start and end):
            return Response({'error': 'Choose posts or a date range to share.'}, status=400)
        if start and end and (end < start or (end - start).days > 92):
            return Response({'error': 'The date range must be at most 92 days.'}, status=400)
        try:
            days = int(data.get('expires_in_days') or SHARE_DEFAULT_DAYS)
        except (TypeError, ValueError):
            days = SHARE_DEFAULT_DAYS
        days = max(1, min(days, SHARE_MAX_DAYS))
        link = CalendarShareLink.objects.create(
            client=client, label=str(data.get('label') or '')[:200],
            start_date=start, end_date=end, post_refs=refs,
            allow_feedback=bool(data.get('allow_feedback', True)),
            expires_at=timezone.now() + timedelta(days=days),
            created_by=request.user,
        )
        return Response(_share_link_json(link, request), status=201)


class CalendarShareLinkRevokeView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        from .models import CalendarShareLink

        ids, err = scope_client_ids(request)
        if err is not None:
            return err
        qs = CalendarShareLink.objects.all()
        if ids is not None:
            qs = qs.filter(client_id__in=ids)
        link = qs.filter(pk=pk).first()
        if link is None:
            return Response({'error': 'Not found.'}, status=404)
        if link.revoked_at is None:
            link.revoked_at = timezone.now()
            link.save(update_fields=['revoked_at'])
        return Response(_share_link_json(link, request))


def _link_items(link, request):
    """The posts a share link shows, public-safe fields only."""
    from .calendar_feed import build_feed, workspace_tz
    from datetime import date as _date, datetime as _dt, time as _time

    tz = workspace_tz(link.client)
    if link.post_refs:
        start = _dt.combine(_date(2000, 1, 1), _time.min, tzinfo=tz)
        end = _dt.combine(_date(2100, 1, 1), _time.min, tzinfo=tz)
    else:
        start = _dt.combine(link.start_date, _time.min, tzinfo=tz)
        end = _dt.combine(link.end_date + timedelta(days=1), _time.min, tzinfo=tz)

    class _Viewer:                       # a customer: client-visible notes only
        role = 'client'

        @staticmethod
        def can_access_client(_cid):
            return False

    data = build_feed(client_ids=[link.client_id], start=start, end=end, tz=tz,
                      profile=_Viewer(), request=request, include_notes=not link.post_refs)
    items = data['items']
    if link.post_refs:
        wanted = {(r['type'], r['id']) for r in link.post_refs}
        items = [i for i in items if i['kind'] == 'post'
                 and (i['source']['type'], i['source']['id']) in wanted]
    else:
        items = [i for i in items if i['kind'] in ('post', 'note')]
    # Public-safe fields only: no author, errors, edit rights or metrics.
    return [{k: i.get(k) for k in _PUBLIC_FIELDS if k in i} for i in items], tz


def _decisions(link, items):
    """Latest customer decision per post on this link."""
    from .models import PostComment

    out = {}
    for c in (PostComment.objects.filter(share_link=link)
              .exclude(kind='comment').order_by('created_at')):
        key = f'unified:{c.unified_post_id}' if c.unified_post_id else f'calendar:{c.calendar_post_id}'
        out[key] = {'decision': c.kind, 'at': c.created_at.isoformat(), 'by': c.author_name}
    # Composer posts: which version the customer decided on.
    from .post_audit_models import PostApprovalEvent
    for ev in (PostApprovalEvent.objects.filter(share_link=link, kind__in=('approved', 'changes_requested'))
               .select_related('revision').order_by('created_at', 'id')):
        out[f'unified:{ev.unified_post_id}'] = {
            'decision': 'approve' if ev.kind == 'approved' else 'changes_requested',
            'at': ev.created_at.isoformat(), 'by': ev.actor_name,
            'revision': ev.revision.number if ev.revision_id else None,
        }
    return out


@api_view(['GET'])
@permission_classes([AllowAny])
@throttle_classes([ShareViewThrottle])
def public_calendar_share(request, token):
    from django.db.models import F
    from .models import CalendarShareLink

    link = CalendarShareLink.resolve_token(token)
    if link is None:
        return Response({'error': 'This link is invalid, has expired or was turned off.'}, status=404)
    CalendarShareLink.objects.filter(pk=link.pk).update(
        view_count=F('view_count') + 1, last_viewed_at=timezone.now())
    items, tz = _link_items(link, request)
    return Response({
        'workspace': link.client.company or link.client.name,
        'label': link.label,
        'start_date': link.start_date.isoformat() if link.start_date else None,
        'end_date': link.end_date.isoformat() if link.end_date else None,
        'expires_at': link.expires_at.isoformat(),
        'allow_feedback': link.allow_feedback,
        'timezone': str(tz.key),
        'items': items,
        'decisions': _decisions(link, items),
    })


@api_view(['POST'])
@permission_classes([AllowAny])
@throttle_classes([ShareFeedbackThrottle])
def public_calendar_share_feedback(request, token):
    """Customer decision on one post: approve / changes_requested / comment.

    Approving a post that waits for approval records the approval; if it has
    a time in the future it becomes scheduled (and publishes at that time like
    any scheduled post). Nothing is published right away from a public link.
    """
    from .activity_logger import log_activity
    from .models import CalendarPost, CalendarShareLink, PostComment, UnifiedPost

    link = CalendarShareLink.resolve_token(token)
    if link is None:
        return Response({'error': 'This link is invalid, has expired or was turned off.'}, status=404)
    if not link.allow_feedback:
        return Response({'error': 'Feedback is turned off for this link.'}, status=403)

    data = request.data
    decision = data.get('decision')
    if decision not in ('approve', 'changes_requested', 'comment'):
        return Response({'error': 'decision must be approve, changes_requested or comment.'}, status=400)
    message = str(data.get('message') or '').strip()[:2000]
    name = str(data.get('name') or '').strip()[:120] or 'Customer'
    if decision != 'approve' and not message:
        return Response({'error': 'Please write what should change.'}, status=400)
    post_ref = data.get('post') or {}
    kind = post_ref.get('type')
    try:
        pk = int(post_ref.get('id'))
    except (TypeError, ValueError):
        return Response({'error': 'post is required.'}, status=400)

    items, _tz = _link_items(link, request)
    if not any(i['kind'] == 'post' and i['source'] == {'type': kind, 'id': pk} for i in items):
        return Response({'error': 'That post is not part of this link.'}, status=404)

    from .post_audit import (
        StaleRevision, audit_actor, check_expected_revision, clear_approval, current_revision,
        mark_approved, record_event,
    )

    model = UnifiedPost if kind == 'unified' else CalendarPost
    with transaction.atomic(), audit_actor(None, channel='share_link', source='approval', name=name):
        post = (model.objects.select_for_update().filter(pk=pk, client_id=link.client_id).first())
        if post is None:
            return Response({'error': 'That post is not part of this link.'}, status=404)
        reviewable = kind == 'unified' and post.status not in ('published', 'partial', 'publishing',
                                                                'queued', 'cancelled')
        if reviewable and decision != 'comment':
            try:
                check_expected_revision(post, data.get('revision'))
            except StaleRevision as exc:
                return Response({
                    'error': 'This post changed since you opened the page. Reload to see the latest version.',
                    'code': 'stale_revision', 'current_revision': exc.current,
                }, status=409)
        comment = PostComment.objects.create(
            client_id=link.client_id,
            unified_post=post if kind == 'unified' else None,
            calendar_post=post if kind == 'calendar' else None,
            author_name=name, body=message, kind=decision, share_link=link,
        )
        if reviewable and decision == 'approve':
            mark_approved(post, actor=None, channel='share_link', name=name, note=message,
                          share_link=link)
            if post.status == 'pending_approval' and post.scheduled_at and post.scheduled_at > timezone.now():
                post.status = 'scheduled'
                post.save(update_fields=['status', 'updated_at'])
        elif reviewable and decision == 'changes_requested':
            clear_approval(post)
            post.client.refresh_from_db(fields=['requires_approval'])
            if post.client.requires_approval and post.status == 'scheduled':
                post.status = 'pending_approval'
                post.save(update_fields=['status', 'updated_at'])
            record_event(post, 'changes_requested', revision=current_revision(post), actor=None,
                         channel='share_link', name=name, note=message, share_link=link)
        new_status = post.status

    label = {'approve': 'approved', 'changes_requested': 'asked for changes on',
             'comment': 'commented on'}[decision]
    try:
        log_activity(link.client, action_type=f'share_link_{decision}', actor_type='end_user',
                     description=f'{name} {label} a post through a share link',
                     target_object_type='UnifiedPost' if kind == 'unified' else 'CalendarPost',
                     target_object_id=pk, metadata={'share_link_id': link.id})
    except Exception:  # activity log is best-effort
        pass
    return Response({'ok': True, 'decision': decision, 'status': new_status,
                     'comment_id': comment.id}, status=201)


# ═════════════════════════════════════════════════════════════════════════════
# Team comments on a post
# ═════════════════════════════════════════════════════════════════════════════

def _comment_json(c, user=None):
    return {
        'id': c.id,
        'kind': c.kind,
        'body': c.body,
        'author': (c.author.get_full_name() or c.author.username) if c.author else (c.author_name or 'Customer'),
        'author_id': c.author_id,
        'via_share_link': bool(c.share_link_id),
        'created_at': c.created_at.isoformat(),
        'can_delete': bool(user and c.author_id == user.id),
    }


def _resolve_post(request, post_type, post_id):
    from .models import CalendarPost, UnifiedPost

    model = {'unified': UnifiedPost, 'calendar': CalendarPost}.get(post_type)
    if model is None:
        return None, Response({'error': 'post_type must be unified or calendar.'}, status=400)
    try:
        pk = int(post_id)
    except (TypeError, ValueError):
        return None, Response({'error': 'post_id is required.'}, status=400)
    ids, err = scope_client_ids(request)
    if err is not None:
        return None, err
    qs = model.objects.filter(pk=pk)
    if ids is not None:
        qs = qs.filter(client_id__in=ids)
    post = qs.first()
    if post is None:
        return None, Response({'error': 'Post not found.'}, status=404)
    return post, None


class PostCommentListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from .models import PostComment

        qp = request.query_params
        post, err = _resolve_post(request, qp.get('post_type'), qp.get('post_id'))
        if err is not None:
            return err
        field = 'unified_post' if qp.get('post_type') == 'unified' else 'calendar_post'
        qs = PostComment.objects.filter(**{field: post}).select_related('author')
        return Response({'items': [_comment_json(c, request.user) for c in qs]})

    def post(self, request):
        from .models import PostComment

        d = request.data
        post, err = _resolve_post(request, d.get('post_type'), d.get('post_id'))
        if err is not None:
            return err
        body = str(d.get('body') or '').strip()
        if not body:
            return Response({'error': 'Write a comment first.'}, status=400)
        c = PostComment.objects.create(
            client_id=post.client_id,
            unified_post=post if d.get('post_type') == 'unified' else None,
            calendar_post=post if d.get('post_type') == 'calendar' else None,
            author=request.user, body=body[:4000], kind='comment',
        )
        return Response(_comment_json(c, request.user), status=201)


class PostCommentDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, pk):
        from .models import PostComment

        c = PostComment.objects.filter(pk=pk, author=request.user).first()
        if c is None:
            return Response({'error': 'Not found.'}, status=404)
        c.delete()
        return Response(status=204)
