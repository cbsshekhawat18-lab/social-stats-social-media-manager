# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
One calendar feed for everything that lands on the content calendar.

`build_feed()` merges, for a date range of at most `MAX_RANGE_DAYS`:

  * UnifiedPost (the composer) — one card per target platform, with the
    per-platform status taken from its PlatformPublishLog when there is one;
  * CalendarPost (the older single-platform calendar entries);
  * CalendarNote (day notes);
  * occurrences of recurring UnifiedPosts (RRULE), expanded inside the range
    and capped per post.

Every item has the same shape (see `_post_item`), and every status is one of
`FEED_STATUSES`, so the frontend can colour and filter cards without knowing
where they came from. The whole feed is built with a fixed number of queries
whatever the number of posts (prefetch + one credential lookup).
"""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, time, timedelta
from typing import Iterable, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.conf import settings
from django.db.models import Count, Prefetch, Q
from django.utils import timezone

MAX_RANGE_DAYS = 62
MAX_OCCURRENCES_PER_POST = 50
MAX_ITEMS = 2000
PREVIEW_CHARS = 160

# Fixed vocabulary for the UI. Order = the order of the legend.
FEED_STATUSES = ('draft', 'needs_approval', 'scheduled', 'publishing', 'published', 'failed')

_UNIFIED_STATUS_MAP = {
    'draft':            'draft',
    'pending_approval': 'needs_approval',
    'scheduled':        'scheduled',
    'queued':           'scheduled',
    'publishing':       'publishing',
    'published':        'published',
    'partial':          'failed',      # overridden per platform from the log
    'failed':           'failed',
}
_LOG_STATUS_MAP = {
    'success':    'published',
    'failed':     'failed',
    'skipped':    'failed',
    'publishing': 'publishing',
    'pending':    None,                # fall back to the post status
}
# Post statuses that may still be moved or edited.
UNIFIED_MOVABLE = ('draft', 'pending_approval', 'scheduled', 'failed')
CALENDAR_MOVABLE = ('draft', 'scheduled', 'failed')


class FeedError(ValueError):
    """Bad request parameters (bad dates, range too long)."""


# ── Small helpers ────────────────────────────────────────────────────────────

def clean_tags(value) -> list:
    """Normalise a tags payload: list of short, unique, trimmed strings."""
    if value in (None, ''):
        return []
    if isinstance(value, str):
        value = value.split(',')
    if not isinstance(value, (list, tuple)):
        from rest_framework import serializers
        raise serializers.ValidationError('tags must be a list of strings')
    out, seen = [], set()
    for raw in value:
        tag = str(raw).strip()[:40]
        if tag and tag.lower() not in seen:
            seen.add(tag.lower())
            out.append(tag)
        if len(out) >= 20:
            break
    return out


def _csv(raw) -> list:
    if not raw:
        return []
    return [p.strip() for p in str(raw).split(',') if p.strip()]


def workspace_tz(client=None) -> ZoneInfo:
    name = (getattr(client, 'timezone', '') or '') or settings.TIME_ZONE or 'UTC'
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo('UTC')


def parse_range(start_raw, end_raw, tz: ZoneInfo):
    """`start` / `end` are dates (YYYY-MM-DD, end inclusive) or ISO datetimes.
    Returns aware datetimes [start, end)."""
    from django.utils.dateparse import parse_date, parse_datetime

    def _one(raw, is_end):
        if not raw:
            raise FeedError('start and end are required (YYYY-MM-DD)')
        raw = str(raw).strip()
        # Date-only first: Django 5's parse_datetime also accepts a bare
        # YYYY-MM-DD (as midnight), which would lose the inclusive end day.
        d = parse_date(raw) if len(raw) == 10 else None
        if d is None:
            dt = parse_datetime(raw)
            if dt is None:
                raise FeedError(f'Invalid date: {raw}')
            return dt if timezone.is_aware(dt) else dt.replace(tzinfo=tz)
        if is_end:
            d = d + timedelta(days=1)
        return datetime.combine(d, time.min, tzinfo=tz)

    try:
        start, end = _one(start_raw, False), _one(end_raw, True)
    except ValueError as exc:   # parse_date raises on 2026-02-31
        raise FeedError(str(exc)) from exc
    if end <= start:
        raise FeedError('end must be after start')
    if end - start > timedelta(days=MAX_RANGE_DAYS):
        raise FeedError(f'Range too long: at most {MAX_RANGE_DAYS} days per request')
    return start, end


def platform_label(platform: str) -> str:
    from .calendar_serializers import PLATFORM_META
    return PLATFORM_META.get(platform, {}).get('label') or platform.replace('_', ' ').title()


def _absolute(request, url: str) -> str:
    if not url:
        return ''
    if url.startswith(('http://', 'https://', 'data:')) or request is None:
        return url
    return request.build_absolute_uri(url)


def _iso(dt) -> Optional[str]:
    return dt.isoformat() if dt else None


def _user_name(user) -> str:
    if not user:
        return ''
    return (user.get_full_name() or user.username or '').strip()


# ── Accounts (channel name + avatar) ─────────────────────────────────────────

def account_map(client_ids: Iterable[int], request=None) -> dict:
    """{(client_id, platform): {name, avatar}} from the connected credentials.
    Falls back to the workspace name + logo. One query for credentials."""
    from .models import Client, PlatformCredential

    ids = list(client_ids)
    clients = {c.id: c for c in Client.objects.filter(id__in=ids).only('id', 'company', 'name', 'logo')}
    out = {}
    creds = (PlatformCredential.objects
             .filter(client_id__in=ids, is_active=True)
             .only('client_id', 'platform', 'page_name', 'channel_name', 'organization_name')
             .order_by('client_id', 'platform', '-updated_at'))
    for c in creds:
        key = (c.client_id, c.platform)
        if key in out:
            continue
        name = c.page_name or c.channel_name or c.organization_name or ''
        out[key] = {'name': name, 'connected': True}
    result = {}
    for cid, client in clients.items():
        logo = ''
        try:
            logo = client.logo.url if client.logo else ''
        except ValueError:
            logo = ''
        result[cid] = {
            'company': client.company or client.name or '',
            'logo': _absolute(request, logo),
        }
    return {'by_channel': out, 'clients': result}


def _account(accounts: dict, client_id: int, platform: str) -> dict:
    chan = accounts['by_channel'].get((client_id, platform)) or {}
    client = accounts['clients'].get(client_id) or {}
    return {
        'name': chan.get('name') or client.get('company') or platform_label(platform),
        'avatar': client.get('logo') or '',
        'connected': bool(chan),
    }


# ── Item builders ────────────────────────────────────────────────────────────

def _unified_platform_status(post, log) -> str:
    base = _UNIFIED_STATUS_MAP.get(post.status, 'draft')
    if log is not None and post.status in ('publishing', 'published', 'partial', 'failed'):
        mapped = _LOG_STATUS_MAP.get(log.status)
        if mapped:
            return mapped
    return base


def _engagement_metrics(log) -> Optional[dict]:
    eng = getattr(log, 'engagement', None) if log is not None else None
    if eng is None:
        return None
    return {
        'likes': eng.likes, 'comments': eng.comments, 'shares': eng.shares,
        'saves': eng.saves, 'reach': eng.reach, 'impressions': eng.impressions,
        'video_views': eng.video_views,
    }


def _unified_items(post, *, ctx) -> list:
    """One item per target platform (or a single 'unassigned' card)."""
    logs = {lg.platform: lg for lg in post.publish_logs.all()}
    platforms = list(post.target_platforms or []) or ['']
    thumb = (post.media_urls or [''])[0] if post.media_type != 'text' else ''
    when = post.published_at if post.status == 'published' and post.published_at else post.scheduled_at
    items = []
    for platform in platforms:
        override = (post.platform_overrides or {}).get(platform) or {}
        text = (override.get('content') or post.content or post.title or '').strip()
        log = logs.get(platform)
        status = _unified_platform_status(post, log)
        movable = post.status in UNIFIED_MOVABLE and ctx['can_write']
        items.append({
            'kind': 'post',
            'id': f'u{post.id}-{platform or "none"}',
            'source': {'type': 'unified', 'id': post.id},
            'client': {'id': post.client_id, 'name': ctx['accounts']['clients'].get(post.client_id, {}).get('company', '')},
            'platform': platform,
            'platform_label': platform_label(platform) if platform else 'No channel',
            'platforms': list(post.target_platforms or []),
            'account': _account(ctx['accounts'], post.client_id, platform) if platform else None,
            'status': status,
            'raw_status': post.status,
            'scheduled_at': post.scheduled_at.isoformat() if post.scheduled_at else None,
            'published_at': _iso(((log.completed_at if log else None) or post.published_at)
                                 if status == 'published' else None),
            'start': when.isoformat() if when else None,
            'title': post.title or '',
            'text_preview': text[:PREVIEW_CHARS],
            'thumbnail': thumb,
            'media_type': post.media_type,
            'tags': list(post.tags or []),
            'created_by': {'id': post.created_by_id, 'name': _user_name(post.created_by)},
            'ai_assisted': bool(post.ai_generated),
            'is_recurring': bool(post.is_recurring),
            'comment_count': getattr(post, 'comment_count', 0) or 0,
            'post_url': (log.platform_url if log else '') or '',
            'error': (log.error_message[:200] if log is not None and status == 'failed' and log.error_message else ''),
            'can_edit': movable,
            'can_drag': movable,
            'can_retry': status == 'failed' and ctx['can_write'],
            'metrics': _engagement_metrics(log) if status == 'published' else None,
            'revision': post.revision_number,
            'approval_state': _approval_state(post),
        })
    return items


def _approval_state(post) -> str:
    from .post_audit import state_from_annotations
    requires = bool(getattr(post.client, 'requires_approval', False)) if 'client' in post._state.fields_cache \
        else False
    return state_from_annotations(post, requires)


def _occurrence_items(post, start, end, *, ctx) -> list:
    """Virtual cards for the next runs of a recurring post (read-only)."""
    from dateutil.rrule import rrulestr

    rule = (post.recurrence_rule or '').strip()
    if not rule or not post.scheduled_at:
        return []
    if not rule.upper().startswith(('RRULE:', 'DTSTART')):
        rule = 'RRULE:' + rule
    try:
        rr = rrulestr(rule, dtstart=post.scheduled_at)
    except (ValueError, TypeError):
        return []
    out = []
    for dt in rr.xafter(start - timedelta(seconds=1), count=MAX_OCCURRENCES_PER_POST, inc=True):
        if dt >= end:
            break
        if dt == post.scheduled_at:
            continue          # the post itself is already a card
        for base in _unified_items(post, ctx=ctx):
            base.update({
                'kind': 'occurrence',
                'id': f'{base["id"]}@{dt.isoformat()}',
                'status': 'scheduled',
                'scheduled_at': dt.isoformat(),
                'published_at': None,
                'start': dt.isoformat(),
                'can_edit': False, 'can_drag': False, 'can_retry': False,
                'metrics': None, 'error': '', 'post_url': '',
            })
            out.append(base)
    return out


def _calendar_item(cp, *, ctx) -> dict:
    status = cp.status if cp.status in FEED_STATUSES else 'draft'
    when = cp.published_at if status == 'published' and cp.published_at else cp.scheduled_at
    can_write = ctx['can_write'] and ctx['calendar_access'].get(cp.client_id, False)
    movable = cp.status in CALENDAR_MOVABLE and can_write
    text = (cp.caption or cp.title or '').strip()
    metrics = None
    if status == 'published':
        metrics = {
            'likes': cp.likes, 'comments': cp.comments, 'shares': cp.shares,
            'saves': cp.saves, 'reach': cp.reach, 'impressions': cp.impressions,
            'video_views': cp.video_views,
        }
    return {
        'kind': 'post',
        'id': f'c{cp.id}',
        'source': {'type': 'calendar', 'id': cp.id},
        'client': {'id': cp.client_id, 'name': ctx['accounts']['clients'].get(cp.client_id, {}).get('company', '')},
        'platform': cp.platform,
        'platform_label': platform_label(cp.platform),
        'platforms': [cp.platform],
        'account': _account(ctx['accounts'], cp.client_id, cp.platform),
        'status': status,
        'raw_status': cp.status,
        'scheduled_at': cp.scheduled_at.isoformat() if cp.scheduled_at else None,
        'published_at': cp.published_at.isoformat() if cp.published_at else None,
        'start': when.isoformat() if when else None,
        'title': cp.title or '',
        'text_preview': text[:PREVIEW_CHARS],
        'thumbnail': cp.media_url or '',
        'media_type': cp.post_type,
        'tags': list(cp.tags or []),
        'created_by': {'id': cp.created_by_id, 'name': _user_name(cp.created_by)},
        'ai_assisted': False,
        'is_recurring': False,
        'comment_count': getattr(cp, 'comment_count', 0) or 0,
        'post_url': cp.post_url or '',
        'error': '',
        'can_edit': can_write,
        'can_drag': movable,
        'can_retry': False,
        'metrics': metrics,
    }


def _note_item(note, tz, *, ctx) -> dict:
    start = datetime.combine(note.date, time.min, tzinfo=tz)
    return {
        'kind': 'note',
        'id': f'n{note.id}',
        'source': {'type': 'note', 'id': note.id},
        'client': {'id': note.client_id, 'name': ctx['accounts']['clients'].get(note.client_id, {}).get('company', '')},
        'platform': '',
        'date': note.date.isoformat(),
        'start': start.isoformat(),
        'title': note.title,
        'text_preview': (note.note or '')[:PREVIEW_CHARS],
        'is_client_visible': note.is_client_visible,
        'status': None,
        'tags': [],
        'can_edit': ctx['can_write'] and ctx['role'] != 'client',
        'can_drag': False,
    }


# ── Public entry points ──────────────────────────────────────────────────────

def _matches(item, platforms, statuses, tags, created_by) -> bool:
    if platforms and item.get('platform') not in platforms:
        return False
    if statuses and item.get('status') not in statuses:
        return False
    if tags and not (set(t.lower() for t in item.get('tags') or []) & tags):
        return False
    if created_by and str((item.get('created_by') or {}).get('id')) not in created_by:
        return False
    return True


def build_feed(*, client_ids: Optional[list], start, end, tz, profile, request=None,
               platforms=(), statuses=(), tags=(), created_by=(), include_notes=True) -> dict:
    """Return {'items': [...], 'truncated': bool, 'counts': {...}}.

    `client_ids` is the list the caller is allowed to see; None means every
    workspace (superadmin overview)."""
    from .models import CalendarNote, CalendarPost, PlatformPublishLog, UnifiedPost

    role = getattr(profile, 'role', 'client')
    tags_l = {t.lower() for t in tags}

    def _scope(qs):
        return qs if client_ids is None else qs.filter(client_id__in=client_ids)

    in_range = Q(scheduled_at__gte=start, scheduled_at__lt=end) | Q(published_at__gte=start, published_at__lt=end)

    unified_qs = (_scope(UnifiedPost.objects.all())
                  .exclude(status='cancelled')
                  .filter(in_range | Q(is_recurring=True, scheduled_at__lt=end))
                  .select_related('created_by', 'client')
                  .prefetch_related(Prefetch(
                      'publish_logs',
                      queryset=PlatformPublishLog.objects.select_related('engagement')))
                  .annotate(comment_count=Count('team_comments', distinct=True))
                  .order_by('scheduled_at', 'id'))
    from .post_audit import annotate_approval
    unified_qs = annotate_approval(unified_qs)
    calendar_qs = (_scope(CalendarPost.objects.all())
                   .filter(in_range)
                   .select_related('created_by')
                   .annotate(comment_count=Count('team_comments', distinct=True))
                   .order_by('scheduled_at', 'id'))

    unified = list(unified_qs[:MAX_ITEMS])
    calendar = list(calendar_qs[:MAX_ITEMS])
    notes = []
    if include_notes:
        nq = _scope(CalendarNote.objects.all()).filter(date__gte=start.astimezone(tz).date(),
                                                       date__lt=end.astimezone(tz).date() + timedelta(days=1))
        if role == 'client':
            nq = nq.filter(is_client_visible=True)
        notes = list(nq.order_by('date', 'id')[:MAX_ITEMS])

    seen_clients = {p.client_id for p in unified} | {c.client_id for c in calendar} | {n.client_id for n in notes}
    calendar_access = {}
    for cid in {c.client_id for c in calendar}:
        try:
            calendar_access[cid] = bool(profile and profile.can_access_client(cid))
        except Exception:
            calendar_access[cid] = False

    ctx = {
        'accounts': account_map(seen_clients, request),
        'can_write': True,
        'role': role,
        'calendar_access': calendar_access,
    }

    items = []
    for post in unified:
        when = post.published_at if post.status == 'published' and post.published_at else post.scheduled_at
        if when is not None and start <= when < end:
            items.extend(_unified_items(post, ctx=ctx))
        if post.is_recurring and post.status not in ('failed',):
            items.extend(_occurrence_items(post, start, end, ctx=ctx))
    for cp in calendar:
        item = _calendar_item(cp, ctx=ctx)
        when = cp.published_at if cp.status == 'published' and cp.published_at else cp.scheduled_at
        if when is not None and start <= when < end:
            items.append(item)

    items = [i for i in items if _matches(i, platforms, statuses, tags_l, created_by)]
    # Notes have no channel, status or tags: any post filter hides them.
    if not (platforms or statuses or tags_l or created_by):
        items.extend(_note_item(n, tz, ctx=ctx) for n in notes)

    items.sort(key=lambda i: (i.get('start') or '', i['id']))
    truncated = len(items) > MAX_ITEMS or len(unified) >= MAX_ITEMS or len(calendar) >= MAX_ITEMS
    items = items[:MAX_ITEMS]

    counts = defaultdict(int)
    for i in items:
        if i.get('status'):
            counts[i['status']] += 1
    return {'items': items, 'truncated': truncated, 'counts': {s: counts.get(s, 0) for s in FEED_STATUSES}}


def build_backlog(*, client_ids: Optional[list], limit: int = 100) -> list:
    """Undated drafts (UnifiedPost + CalendarPost) for the ideas panel."""
    from .models import CalendarPost, UnifiedPost

    def _scope(qs):
        return qs if client_ids is None else qs.filter(client_id__in=client_ids)

    out = []
    for p in (_scope(UnifiedPost.objects.filter(status='draft', scheduled_at__isnull=True))
              .order_by('-updated_at')[:limit]):
        out.append({
            'kind': 'idea', 'id': f'u{p.id}', 'source': {'type': 'unified', 'id': p.id},
            'client': {'id': p.client_id},
            'title': p.title or '', 'text_preview': (p.content or '')[:PREVIEW_CHARS],
            'platforms': list(p.target_platforms or []), 'tags': list(p.tags or []),
            'ai_assisted': bool(p.ai_generated), 'updated_at': p.updated_at.isoformat(),
        })
    for c in (_scope(CalendarPost.objects.filter(status='draft', scheduled_at__isnull=True))
              .order_by('-updated_at')[:limit]):
        out.append({
            'kind': 'idea', 'id': f'c{c.id}', 'source': {'type': 'calendar', 'id': c.id},
            'client': {'id': c.client_id},
            'title': c.title or '', 'text_preview': (c.caption or '')[:PREVIEW_CHARS],
            'platforms': [c.platform], 'tags': list(c.tags or []),
            'ai_assisted': False, 'updated_at': c.updated_at.isoformat(),
        })
    out.sort(key=lambda i: i['updated_at'], reverse=True)
    return out[:limit]
