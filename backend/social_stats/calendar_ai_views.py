# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Optional AI help for the content calendar and the composer.

Rules (see docs/CALENDAR.md):
  * Off unless ANTHROPIC_API_KEY is set, the workspace setting "AI
    assistance" is on (default on) and the user's "Show AI suggestions" is on
    (default on). When off, every AI endpoint answers 403 `ai_disabled` and
    the UI hides its AI buttons.
  * Autocomplete also needs the user's opt-in (default off).
  * AI only returns suggestions. It never creates, schedules, publishes or
    changes a post. The single write path is `add-drafts`, which the user
    calls after ticking ideas, and it only creates drafts.
  * Every call goes through AIClient (rate limits, daily budget, usage and
    cost log) with the workspace brand voice.

    GET/PUT /api/calendar/ai/settings/
    POST    /api/calendar/ai/assist/        write | rewrite | adapt | hashtags | alt_text | translate
    POST    /api/calendar/ai/autocomplete/
    POST    /api/calendar/ai/plan-week/
    POST    /api/calendar/ai/add-drafts/
    GET     /api/calendar/find-gaps/        (no AI call)
    GET     /api/calendar/best-times/       (no AI call)
    GET     /api/calendar/next-slot/        (no AI call)
"""
from __future__ import annotations

import logging
from datetime import datetime, time, timedelta

from django.conf import settings
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .calendar_feed import FeedError, parse_range, platform_label, workspace_tz
from .calendar_planner_views import single_client
from .post_audit import AuditActorMixin

logger = logging.getLogger(__name__)

# Character limits used when adapting text per platform. Publishers that
# declare MAX_TEXT_LENGTH win over this table.
PLATFORM_CHAR_LIMITS = {
    'twitter': 280, 'x': 280, 'bluesky': 300, 'threads': 500, 'mastodon': 500,
    'instagram': 2200, 'tiktok': 2200, 'facebook': 63206, 'linkedin': 3000,
    'pinterest': 500, 'youtube': 5000, 'google_my_business': 1500, 'telegram': 4096,
}
REWRITE_STYLES = {
    'shorter': 'Make it noticeably shorter (about half the length) and keep the key message.',
    'longer': 'Make it longer and richer: add a concrete detail or example, keep the tone.',
    'friendlier': 'Make it warmer, more casual and friendly.',
    'professional': 'Make it more professional and polished, no slang.',
}
ASSIST_ACTIONS = ('write', 'rewrite', 'adapt', 'hashtags', 'alt_text', 'translate')
DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']


def char_limit(platform: str) -> int:
    try:
        from .publishers import get_publisher
        limit = getattr(get_publisher(platform), 'MAX_TEXT_LENGTH', 0) or 0
        if limit:
            return int(limit)
    except Exception:
        pass
    return PLATFORM_CHAR_LIMITS.get(platform, 2200)


# ── On / off state ───────────────────────────────────────────────────────────

def ai_state(user, client) -> dict:
    from .models import UserAIPreference
    from .ai import rate_limiter

    pref = UserAIPreference.objects.filter(user=user).first()
    show = pref.show_ai_suggestions if pref else True
    autocomplete = pref.ai_autocomplete if pref else False
    configured = bool(getattr(settings, 'ANTHROPIC_API_KEY', ''))
    workspace = (client.features_enabled or {}).get('ai_assistance', True) is not False
    enabled = configured and workspace and show
    state = {
        'configured': configured,
        'workspace_enabled': workspace,
        'show_ai_suggestions': show,
        'ai_autocomplete': autocomplete,
        'enabled': enabled,
        'autocomplete_enabled': enabled and autocomplete,
        'quota': None,
    }
    if enabled:
        try:
            state['quota'] = rate_limiter.get_usage(client.id)
        except Exception:
            state['quota'] = None
    return state


def _ai_off(state):
    if not state['configured']:
        why = 'AI is not set up on this server.'
    elif not state['workspace_enabled']:
        why = 'AI assistance is turned off for this workspace.'
    else:
        why = 'AI suggestions are turned off in your settings.'
    return Response({'error': why, 'code': 'ai_disabled'}, status=403)


def _gate(request, *, autocomplete=False):
    """(client, state, None) or (None, None, error Response)."""
    client, err = single_client(request, request.data.get('client_id') or request.query_params.get('client_id'))
    if err is not None:
        return None, None, err
    state = ai_state(request.user, client)
    if not state['enabled'] or (autocomplete and not state['autocomplete_enabled']):
        return None, None, _ai_off(state)
    return client, state, None


def _ai_error(exc):
    from .ai import RateLimited
    if isinstance(exc, RateLimited):
        return Response({'error': 'You have used today\'s AI quota. Try again tomorrow.',
                         'code': 'quota', 'limit': getattr(exc, 'limit', None),
                         'used': getattr(exc, 'used', None)}, status=429)
    logger.warning('calendar AI call failed: %s', type(exc).__name__)
    return Response({'error': 'The AI service did not answer. Please try again.',
                     'code': 'ai_failed'}, status=503)


def _system(client, extra=''):
    from .ai_helpers import brand_voice_prompt
    voice = brand_voice_prompt(client)
    text = ('You help a social media manager write posts. Write ready-to-post text only: '
            'no preamble, no quotes around it, no explanations. Return ONLY valid JSON.')
    if voice:
        text += '\n\nThis workspace has a brand voice. Follow it:\n' + voice
    return text + (('\n\n' + extra) if extra else '')


def _clip(text, n=4000):
    return str(text or '').strip()[:n]


# ── Settings ─────────────────────────────────────────────────────────────────

class CalendarAISettingsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        client, err = single_client(request, request.query_params.get('client_id'))
        if err is not None:
            return err
        return Response(ai_state(request.user, client))

    def put(self, request):
        from .models import UserAIPreference

        client, err = single_client(request, request.data.get('client_id') or request.query_params.get('client_id'))
        if err is not None:
            return err
        d = request.data
        if 'workspace_enabled' in d:
            profile = request.user.profile
            is_owner = profile.role == 'client' and profile.client_id == client.id
            if profile.role not in ('superadmin', 'staff') and not is_owner:
                return Response({'error': 'Only the workspace owner can change this.'}, status=403)
            features = dict(client.features_enabled or {})
            features['ai_assistance'] = bool(d.get('workspace_enabled'))
            client.features_enabled = features
            client.save(update_fields=['features_enabled'])
        if 'show_ai_suggestions' in d or 'ai_autocomplete' in d:
            pref, _ = UserAIPreference.objects.get_or_create(user=request.user)
            if 'show_ai_suggestions' in d:
                pref.show_ai_suggestions = bool(d.get('show_ai_suggestions'))
            if 'ai_autocomplete' in d:
                pref.ai_autocomplete = bool(d.get('ai_autocomplete'))
            pref.save()
        return Response(ai_state(request.user, client))


# ── Composer helpers ─────────────────────────────────────────────────────────

class CalendarAIAssistView(APIView):
    """Suggestions only. Never touches a post."""
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from .ai import AIClient, AIError, RateLimited

        client, _state, err = _gate(request)
        if err is not None:
            return err
        d = request.data
        action = d.get('action')
        if action not in ASSIST_ACTIONS:
            return Response({'error': f'action must be one of {", ".join(ASSIST_ACTIONS)}'}, status=400)
        text = _clip(d.get('text'))
        platforms = [str(p) for p in (d.get('platforms') or []) if p][:10]
        ai = AIClient(client=client, user=request.user, feature=f'calendar_{action}')

        try:
            if action == 'write':
                idea = _clip(d.get('idea') or text, 1000)
                if not idea:
                    return Response({'error': 'Write a short idea first.'}, status=400)
                target = platforms[0] if platforms else ''
                limit = char_limit(target) if target else 2200
                data = ai.extract_json(
                    f'Idea: {idea}\nPlatform: {platform_label(target) if target else "any"}\n'
                    f'Maximum length: {limit} characters.\n'
                    'Write 3 different post options. JSON: {"options": ["...", "...", "..."]}',
                    system=_system(client), max_tokens=1200, temperature=0.8)
                out = [{'text': str(t)} for t in (data.get('options') or [])[:3] if t]
                return self._ok(action, out, client)

            if action == 'rewrite':
                style = d.get('style')
                if style not in REWRITE_STYLES or not text:
                    return Response({'error': 'text and style (shorter, longer, friendlier, professional) '
                                              'are required.'}, status=400)
                data = ai.extract_json(
                    f'Rewrite this post. {REWRITE_STYLES[style]}\n\nPost:\n{text}\n\n'
                    'Give 2 options. JSON: {"options": ["...", "..."]}',
                    system=_system(client), max_tokens=1200, temperature=0.7)
                out = [{'text': str(t)} for t in (data.get('options') or [])[:2] if t]
                return self._ok(action, out, client)

            if action == 'adapt':
                if not text or not platforms:
                    return Response({'error': 'text and platforms are required.'}, status=400)
                limits = {p: char_limit(p) for p in platforms}
                spec = '\n'.join(f'- {p}: max {limits[p]} characters' for p in platforms)
                data = ai.extract_json(
                    f'Adapt this post for each platform, following its style and staying under its '
                    f'character limit.\n{spec}\n\nPost:\n{text}\n\n'
                    'JSON: {"variants": [{"platform": "<key>", "text": "..."}]}',
                    system=_system(client), max_tokens=2000, temperature=0.6)
                out = []
                for v in data.get('variants') or []:
                    p = str(v.get('platform') or '')
                    if p not in limits:
                        continue
                    body = str(v.get('text') or '')
                    out.append({'platform': p, 'text': body, 'limit': limits[p],
                                'length': len(body), 'over_limit': len(body) > limits[p]})
                return self._ok(action, out, client)

            if action == 'hashtags':
                if not text:
                    return Response({'error': 'Write the post text first.'}, status=400)
                from .ai.content_views import _ai_call_json
                data = _ai_call_json(ai=ai, template='hashtag_research', content=text,
                                     platform=platforms[0] if platforms else 'instagram',
                                     count=int(d.get('count') or 12), niche='', location='',
                                     language=str(d.get('language') or 'English'))
                tags = []
                for h in data.get('hashtags') or []:
                    tag = h.get('tag') if isinstance(h, dict) else h
                    if tag:
                        tag = str(tag).strip()
                        tags.append({'text': tag if tag.startswith('#') else f'#{tag}',
                                     'rationale': (h.get('rationale') if isinstance(h, dict) else '') or ''})
                return self._ok(action, tags, client)

            if action == 'alt_text':
                from .ai.image_views import _resolve_image_payload, _vision_json
                try:
                    b64, media_type = _resolve_image_payload(request)
                except AIError as exc:
                    return Response({'error': str(exc)}, status=400)
                data = _vision_json(ai=ai, template='alt_text', b64=b64, media_type=media_type,
                                    language=str(d.get('language') or 'English'), max_chars=140)
                alt = str(data.get('alt_text') or '').strip()
                return self._ok(action, [{'text': alt}] if alt else [], client)

            if action == 'translate':
                language = _clip(d.get('language'), 40)
                if not text or not language:
                    return Response({'error': 'text and language are required.'}, status=400)
                data = ai.extract_json(
                    f'Translate this post into {language}. Keep emojis, hashtags, links and the tone.\n\n'
                    f'{text}\n\nJSON: {{"text": "..."}}',
                    system=_system(client), max_tokens=1500, temperature=0.3)
                body = str(data.get('text') or '').strip()
                return self._ok(action, [{'text': body}] if body else [], client)
        except (AIError, RateLimited) as exc:
            return _ai_error(exc)
        return Response({'error': 'Unknown action.'}, status=400)

    @staticmethod
    def _ok(action, suggestions, client):
        from .ai import rate_limiter
        try:
            quota = rate_limiter.get_usage(client.id)
        except Exception:
            quota = None
        return Response({'action': action, 'suggestions': suggestions, 'quota': quota})


class CalendarAIAutocompleteView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from .ai import AIClient, AIError, RateLimited

        client, _state, err = _gate(request, autocomplete=True)
        if err is not None:
            return err
        text = _clip(request.data.get('text'), 2000)
        if len(text) < 12:
            return Response({'completion': ''})
        platform = str(request.data.get('platform') or '')
        ai = AIClient(client=client, user=request.user, feature='calendar_autocomplete')
        try:
            raw = ai.complete(
                f'Continue this {platform_label(platform) if platform else "social media"} post with the next '
                f'few words (at most one sentence). Reply with ONLY the continuation, no quotes.\n\n{text}',
                system=_system(client).replace('Return ONLY valid JSON.', ''),
                max_tokens=60, temperature=0.4, fast=True)
        except (AIError, RateLimited) as exc:
            return _ai_error(exc)
        completion = (raw or '').strip().strip('"').split('\n')[0][:200]
        if completion and not text.endswith((' ', '\n')) and not completion.startswith((',', '.', '!', '?')):
            completion = ' ' + completion
        return Response({'completion': completion})


# ── Best times / slots (no AI call) ──────────────────────────────────────────

def _next_at(day_of_week: int, hour: int, minute: int, tz, after=None):
    now = (after or timezone.now()).astimezone(tz)
    days = (day_of_week - now.weekday()) % 7
    cand = datetime.combine(now.date() + timedelta(days=days), time(hour, minute), tzinfo=tz)
    if cand <= now:
        cand += timedelta(days=7)
    return cand


def best_times(client, platform: str = '', limit: int = 3) -> dict:
    """2–3 good posting times: the workspace's own analytics first, then its
    posting schedule, then industry defaults."""
    from .calendar_views import INDUSTRY_BEST_TIMES
    from .models import PostingSchedule

    tz = workspace_tz(client)
    times, source = [], ''
    try:
        from .ai.content_views import _build_engagement_map
        emap = _build_engagement_map(client, platform or None, days=90)
    except Exception:
        emap = {}
    scored = []
    for day_name, hours in (emap or {}).items():
        if day_name in DAY_NAMES:
            for hour, score in hours.items():
                scored.append((score, DAY_NAMES.index(day_name), int(hour)))
    if len(scored) >= 3:
        source = 'analytics'
        scored.sort(reverse=True)
        times = [{'day_of_week': d, 'hour': h, 'minute': 0} for _s, d, h in scored[:limit]]
    if not times:
        qs = PostingSchedule.objects.filter(client=client, is_active=True)
        if platform:
            qs = qs.filter(platform=platform)
        rows = list(qs.order_by('day_of_week', 'hour', 'minute')[:limit])
        if rows:
            source = 'schedule'
            times = [{'day_of_week': r.day_of_week, 'hour': r.hour, 'minute': r.minute} for r in rows]
    if not times:
        source = 'industry'
        defaults = INDUSTRY_BEST_TIMES.get(platform) or INDUSTRY_BEST_TIMES.get('instagram', [])
        times = [{'day_of_week': t['day_of_week'], 'hour': t['hour'], 'minute': t.get('minute', 0)}
                 for t in defaults[:limit]]
    for t in times:
        t['label'] = f'{DAY_NAMES[t["day_of_week"]][:3]} {t["hour"]:02d}:{t["minute"]:02d}'
        t['next_at'] = _next_at(t['day_of_week'], t['hour'], t['minute'], tz).isoformat()
    times.sort(key=lambda t: t['next_at'])
    return {'source': source, 'timezone': str(tz.key), 'times': times}


class CalendarBestTimesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        client, err = single_client(request, request.query_params.get('client_id'))
        if err is not None:
            return err
        return Response(best_times(client, request.query_params.get('platform') or ''))


def _busy_times(client, start, end):
    from .models import CalendarPost, UnifiedPost
    busy = list(UnifiedPost.objects.filter(client=client, scheduled_at__gte=start, scheduled_at__lt=end)
                .exclude(status='cancelled').values_list('scheduled_at', flat=True))
    busy += list(CalendarPost.objects.filter(client=client, scheduled_at__gte=start, scheduled_at__lt=end)
                 .values_list('scheduled_at', flat=True))
    return busy


def free_slots(client, platform='', count=1, after=None, horizon_days=28):
    """Next posting-schedule (or best-time) slots with nothing planned within
    30 minutes."""
    from .models import PostingSchedule

    tz = workspace_tz(client)
    after = after or timezone.now() + timedelta(minutes=5)
    qs = PostingSchedule.objects.filter(client=client, is_active=True)
    if platform:
        qs = qs.filter(platform=platform)
    pattern = [(r.day_of_week, r.hour, r.minute) for r in qs]
    source = 'schedule'
    if not pattern:
        source = 'best_times'
        pattern = [(t['day_of_week'], t['hour'], t['minute']) for t in best_times(client, platform)['times']]
    if not pattern:
        return source, []
    busy = _busy_times(client, after - timedelta(minutes=30), after + timedelta(days=horizon_days + 1))
    out = []
    day0 = after.astimezone(tz).date()
    for offset in range(horizon_days):
        d = day0 + timedelta(days=offset)
        for dow, hour, minute in sorted(set(pattern), key=lambda p: (p[1], p[2])):
            if dow != d.weekday():
                continue
            cand = datetime.combine(d, time(hour, minute), tzinfo=tz)
            if cand <= after:
                continue
            if any(abs((cand - b).total_seconds()) < 1800 for b in busy):
                continue
            out.append(cand)
            busy.append(cand)
            if len(out) >= count:
                return source, out
    return source, out


class CalendarNextSlotView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        client, err = single_client(request, request.query_params.get('client_id'))
        if err is not None:
            return err
        source, slots = free_slots(client, request.query_params.get('platform') or '')
        if not slots:
            return Response({'error': 'No free slot in the next 4 weeks. Add posting times in the schedule.',
                             'code': 'no_slot'}, status=404)
        return Response({'source': source, 'scheduled_at': slots[0].isoformat(),
                         'timezone': str(workspace_tz(client).key)})


class CalendarFindGapsView(APIView):
    """Days in the range with nothing planned (no AI call)."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from .models import CalendarPost, PlatformCredential, UnifiedPost

        client, err = single_client(request, request.query_params.get('client_id'))
        if err is not None:
            return err
        tz = workspace_tz(client)
        try:
            start, end = parse_range(request.query_params.get('start'), request.query_params.get('end'), tz)
        except FeedError as exc:
            return Response({'error': str(exc)}, status=400)
        today = timezone.now().astimezone(tz).date()
        planned = {}
        for when, plats in (UnifiedPost.objects.filter(client=client, scheduled_at__gte=start, scheduled_at__lt=end)
                            .exclude(status__in=['cancelled', 'failed'])
                            .values_list('scheduled_at', 'target_platforms')):
            planned.setdefault(when.astimezone(tz).date(), set()).update(plats or [])
        for when, plat in (CalendarPost.objects.filter(client=client, scheduled_at__gte=start, scheduled_at__lt=end)
                           .exclude(status='failed').values_list('scheduled_at', 'platform')):
            planned.setdefault(when.astimezone(tz).date(), set()).add(plat)
        channels = sorted(set(PlatformCredential.objects.filter(client=client, is_active=True)
                              .values_list('platform', flat=True)))
        gaps = []
        d = max(start.astimezone(tz).date(), today)
        last = (end - timedelta(seconds=1)).astimezone(tz).date()
        while d <= last:
            have = planned.get(d, set())
            missing = [c for c in channels if c not in have]
            if not have or missing:
                gaps.append({'date': d.isoformat(), 'empty': not have, 'missing_channels': missing})
            d += timedelta(days=1)
        return Response({'gaps': gaps, 'channels': channels, 'timezone': str(tz.key)})


# ── Plan my week ─────────────────────────────────────────────────────────────

class CalendarPlanWeekView(APIView):
    """Ideas with suggested times. Nothing is saved here."""
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from .ai import AIClient, AIError, RateLimited
        from .models import PlatformCredential

        client, _state, err = _gate(request)
        if err is not None:
            return err
        d = request.data
        goal = _clip(d.get('goal'), 500)
        if not goal:
            return Response({'error': 'Tell the AI what this week is about.'}, status=400)
        try:
            count = max(1, min(int(d.get('count') or 5), 14))
        except (TypeError, ValueError):
            count = 5
        platforms = [str(p) for p in (d.get('platforms') or []) if p][:6] or sorted(set(
            PlatformCredential.objects.filter(client=client, is_active=True).values_list('platform', flat=True)
        ))[:6] or ['instagram']
        tz = workspace_tz(client)
        week_start = parse_date(str(d.get('week_start') or '')) if d.get('week_start') else None
        after = timezone.now() + timedelta(minutes=30)
        if week_start:
            after = max(after, datetime.combine(week_start, time.min, tzinfo=tz))
        dates = [d_ for d_ in (d.get('dates') or []) if parse_date(str(d_))][:14]
        _src, slots = free_slots(client, '', count=count * 2, after=after, horizon_days=14)
        if dates:
            wanted = {str(x) for x in dates}
            slots = [s for s in slots if s.astimezone(tz).date().isoformat() in wanted] or slots

        ai = AIClient(client=client, user=request.user, feature='calendar_plan_week')
        try:
            data = ai.extract_json(
                f'Goal for this week: {goal}\nChannels: {", ".join(platforms)}\n'
                f'Write {count} post ideas that work toward the goal, spread across the channels. '
                'Each idea needs a short title and the ready-to-post text (respect each channel\'s '
                'usual length). JSON: {"ideas": [{"title": "...", "text": "...", "platform": "<channel key>", '
                '"why": "one short reason"}]}',
                system=_system(client), max_tokens=3000, temperature=0.8)
        except (AIError, RateLimited) as exc:
            return _ai_error(exc)
        ideas = []
        for i, idea in enumerate((data.get('ideas') or [])[:count]):
            platform = str(idea.get('platform') or '')
            if platform not in platforms:
                platform = platforms[i % len(platforms)]
            when = slots[i] if i < len(slots) else None
            ideas.append({
                'key': i,
                'title': _clip(idea.get('title'), 200),
                'text': _clip(idea.get('text')),
                'platform': platform,
                'why': _clip(idea.get('why'), 300),
                'scheduled_at': when.isoformat() if when else None,
            })
        return Response({'ideas': ideas, 'timezone': str(tz.key), 'goal': goal})


class CalendarAddDraftsView(AuditActorMixin, APIView):
    """The explicit "Add as drafts" step after Plan my week. Creates DRAFTS
    only (status=draft, never scheduled), flagged as AI-assisted."""
    permission_classes = [IsAuthenticated]
    audit_source = 'ai'

    def post(self, request):
        from .models import UnifiedPost

        client, _state, err = _gate(request)
        if err is not None:
            return err
        raw = request.data.get('ideas') or []
        if not isinstance(raw, list) or not raw:
            return Response({'error': 'Tick at least one idea.'}, status=400)
        goal = _clip(request.data.get('goal'), 500)
        now = timezone.now()
        created = []
        for idea in raw[:14]:
            if not isinstance(idea, dict):
                continue
            text = _clip(idea.get('text'))
            if not text:
                continue
            when = parse_datetime(str(idea.get('scheduled_at') or '')) if idea.get('scheduled_at') else None
            if when is not None and (timezone.is_naive(when) or when <= now):
                when = None
            platform = str(idea.get('platform') or '')
            post = UnifiedPost.objects.create(
                client=client, created_by=request.user,
                title=_clip(idea.get('title'), 200), content=text,
                target_platforms=[platform] if platform else [],
                status='draft', scheduled_at=when,
                ai_generated=True, ai_prompt=goal,
            )
            created.append(post.id)
        if not created:
            return Response({'error': 'Nothing to add.'}, status=400)
        return Response({'created': created, 'status': 'draft'}, status=201)
