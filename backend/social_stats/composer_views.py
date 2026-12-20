# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
REST API for the Unified Composer.

ViewSets:
  - UnifiedPostViewSet  — CRUD + publish_now / schedule / duplicate / add_to_queue / preview
  - MediaAssetViewSet   — list / retrieve / delete + upload (single + bulk)
  - PostQueueViewSet    — CRUD + add_items / reorder / pause / resume

APIView:
  - PreflightCheckView  — POST a draft post; returns per-platform validation
                          summary BEFORE publishing.

All viewsets use TenantScopedMixin to enforce tenant isolation; client_id is
always derived from the authenticated user — never trusted from the body.
"""
from __future__ import annotations

import logging
from typing import Optional

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from .composer_serializers import (
    UnifiedPostSerializer, UnifiedPostListSerializer,
    MediaAssetSerializer, PostQueueSerializer, QueuedItemSerializer,
)
from .models import (
    UnifiedPost, MediaAsset, PostQueue, QueuedItem,
    PlatformCredential,
)
from .orchestrator import publish_unified_post
from .publishers import get_publisher
from . import media_service
from .tenant_mixins import TenantScopedMixin
from .marketplace_permissions import (
    check_action, deny_response, approval_pending_response,
)
from .activity_logger import log_activity_for_request
from .post_audit import (
    AuditActorMixin, StaleRevision, check_expected_revision, clear_approval, current_revision,
    mark_approved, publish_allowed, record_event,
)

logger = logging.getLogger(__name__)


def _stale_response(exc):
    return Response({
        'detail': 'This post changed since you opened it. Reload to review the latest version.',
        'code': 'stale_revision', 'current_revision': exc.current,
    }, status=409)


# ── Unified posts ─────────────────────────────────────────────────────────────
class UnifiedPostViewSet(AuditActorMixin, TenantScopedMixin, viewsets.ModelViewSet):
    queryset = UnifiedPost.objects.prefetch_related('publish_logs').all()

    def get_serializer_class(self):
        if self.action == 'list':
            return UnifiedPostListSerializer
        return UnifiedPostSerializer

    def get_queryset(self):
        qs = super().get_queryset()
        params = self.request.query_params
        if params.get('status'):
            qs = qs.filter(status=params['status'])
        if params.get('platform'):
            qs = qs.filter(target_platforms__contains=[params['platform']])
        return qs

    # ── — close audit gap 4.2: create/update/destroy were ungated ─
    # The publish path (publish_now) already calls check_action for
    # 'publish_posts'. CRUD must also enforce the matching marketplace keys
    # so an agency without `draft_posts` can't sneak in posts via POST and
    # an agency without `delete_posts` can't DELETE through the front door.
    # We use check_action manually rather than UnifiedPermission to keep the
    # diff narrow and match the existing publish_now style. End users (role
    # 'owner') and superadmins always pass — only marketplace agencies hit
    # the gate. Approval-required outcomes return a 202 just like publish_now.

    def _gate_or_pending(self, action_key: str, *, action_type: str, payload: dict | None = None,
                         target_object_id: int | None = None, preview: str = ''):
        """Run check_action; return None on allowed, or a Response to short-circuit."""
        client_id = self.request.data.get('client') or self.request.data.get('client_id')
        if not client_id and target_object_id:
            try:
                client_id = UnifiedPost.objects.values_list('client_id', flat=True).get(id=target_object_id)
            except UnifiedPost.DoesNotExist:
                return None
        if not client_id:
            # The view's own validation will surface a clearer error.
            return None
        from .models import Client
        client = Client.objects.filter(id=client_id).first()
        if not client:
            return None
        verdict, ctx = check_action(
            self.request, client, action_key,
            action_type=action_type,
            payload=payload or {},
            target_object_type='UnifiedPost',
            target_object_id=target_object_id,
            preview=preview,
        )
        if verdict == 'denied':
            return deny_response(ctx['reason'])
        if verdict == 'approval_required':
            return approval_pending_response(ctx['approval'])
        return None

    def _processing_paused_response(self, client):
        """423 Locked when the workspace restricted processing (GDPR/DPDP)."""
        if client is not None and getattr(client, 'is_processing_paused', False):
            return Response(
                {'detail': 'Data processing is paused for this workspace. '
                           'Resume processing in Privacy settings to compose or publish.'},
                status=423,
            )
        return None

    def create(self, request, *args, **kwargs):
        denial = self._gate_or_pending(
            'draft_posts',
            action_type='draft_post',
            payload={'platforms': list(request.data.get('target_platforms') or [])},
            preview=(request.data.get('content') or '')[:300],
        )
        if denial is not None:
            return denial
        client_id = self.resolved_client_id()
        if client_id:
            from .models import Client
            paused = self._processing_paused_response(Client.objects.filter(id=client_id).first())
            if paused is not None:
                return paused
        return super().create(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        # Resolve the target post to evaluate its client. TenantScopedMixin
        # already filters get_object() to the active client, so the lookup
        # is safe.
        post = self.get_object()
        verdict, ctx = check_action(
            request, post.client, 'delete_posts',
            action_type='delete_post',
            payload={'post_id': post.id, 'platforms': list(post.target_platforms or [])},
            target_object_type='UnifiedPost',
            target_object_id=post.id,
            preview=(post.content or '')[:300],
        )
        if verdict == 'denied':
            return deny_response(ctx['reason'])
        if verdict == 'approval_required':
            return approval_pending_response(ctx['approval'])
        return super().destroy(request, *args, **kwargs)

    # ── Custom actions ───────────────────────────────────────────────────
    @action(detail=True, methods=['post'])
    def publish_now(self, request, pk=None):
        post = self.get_object()
        paused = self._processing_paused_response(post.client)
        if paused is not None:
            return paused
        if post.status not in ('draft', 'scheduled', 'failed', 'partial', 'pending_approval'):
            return Response(
                {'detail': f'Cannot publish a post in status {post.status}'},
                status=400,
            )

        # Marketplace gate (): if the actor is agency-side, must hold
        # the publish_posts permission; if it's flagged for approval, intercept.
        verdict, ctx = check_action(
            request, post.client, 'publish_posts',
            action_type='publish_post',
            payload={
                'post_id':    post.id,
                'platforms':  list(post.target_platforms or []),
                'scheduled':  False,
                'revision':   current_revision(post).number,
            },
            target_object_type='UnifiedPost',
            target_object_id=post.id,
            preview=(post.content or '')[:300],
        )
        if verdict == 'denied':
            return deny_response(ctx['reason'])
        if verdict == 'approval_required':
            return approval_pending_response(ctx['approval'])

        if not publish_allowed(post):
            post.status = 'pending_approval'
            post.save(update_fields=['status'])
            from .notification_watchers import notify_approver_for_post
            notify_approver_for_post.delay(post.id)
            return Response(
                {'detail': 'Post requires approval before publishing.', 'status': 'pending_approval'},
                status=202,
            )
        post.status = 'queued'
        post.scheduled_at = timezone.now()
        post.save(update_fields=['status', 'scheduled_at'])
        publish_unified_post.delay(post.id)

        log_activity_for_request(
            request, post.client,
            action_type='post_published',
            description=f'Published post to {", ".join(post.target_platforms or [])}',
            severity='notice',
            target_object_type='UnifiedPost',
            target_object_id=post.id,
            metadata={'platforms': list(post.target_platforms or [])},
            is_reversible=True,
        )
        return Response(UnifiedPostSerializer(post).data)

    @action(detail=True, methods=['post'])
    def schedule(self, request, pk=None):
        post = self.get_object()
        paused = self._processing_paused_response(post.client)
        if paused is not None:
            return paused
        when = request.data.get('scheduled_at')
        if not when:
            return Response({'detail': 'scheduled_at is required (ISO 8601)'}, status=400)
        try:
            from django.utils.dateparse import parse_datetime
            dt = parse_datetime(when)
            if dt is None:
                raise ValueError
        except ValueError:
            return Response({'detail': 'Invalid scheduled_at — expected ISO 8601 datetime'}, status=400)
        if dt < timezone.now():
            return Response({'detail': 'scheduled_at must be in the future'}, status=400)
        post.scheduled_at = dt
        # A workspace that requires approval keeps the time but waits for an
        # approval of this exact version before it can be scheduled.
        post.status = 'scheduled' if publish_allowed(post) else 'pending_approval'
        post.save(update_fields=['scheduled_at', 'status'])
        if post.status == 'pending_approval':
            from .notification_watchers import notify_approver_for_post
            notify_approver_for_post.delay(post.id)
        return Response(UnifiedPostSerializer(post).data)

    @action(detail=True, methods=['post'])
    def reschedule(self, request, pk=None):
        """Move a post to another time from the calendar (drag and drop).

        Same validation as `schedule` (ISO 8601, in the future, processing
        not paused) plus: published / publishing / queued / partially
        published / cancelled posts can't move. A draft stays a draft and a
        post waiting for approval keeps waiting; a scheduled or failed post
        becomes scheduled.
        """
        post = self.get_object()
        paused = self._processing_paused_response(post.client)
        if paused is not None:
            return paused
        if post.status not in ('draft', 'pending_approval', 'scheduled', 'failed'):
            return Response(
                {'detail': f'A {post.status.replace("_", " ")} post can\'t be moved.', 'code': 'not_movable'},
                status=400,
            )
        from django.utils.dateparse import parse_datetime
        raw = request.data.get('scheduled_at')
        dt = parse_datetime(str(raw)) if raw else None
        if dt is None:
            return Response({'detail': 'scheduled_at is required (ISO 8601 datetime)'}, status=400)
        if timezone.is_naive(dt):
            dt = timezone.make_aware(dt, timezone.get_current_timezone())
        if dt <= timezone.now():
            return Response({'detail': 'Pick a time in the future.', 'code': 'in_past'}, status=400)
        previous = post.scheduled_at
        post.scheduled_at = dt
        fields = ['scheduled_at', 'updated_at']
        if post.status == 'failed':
            post.status = 'scheduled'
            fields.append('status')
        post.save(update_fields=fields)
        log_activity_for_request(
            request, post.client,
            action_type='post_rescheduled',
            description=f'Moved post to {dt.isoformat()}',
            target_object_type='UnifiedPost',
            target_object_id=post.id,
            metadata={'from': previous.isoformat() if previous else None, 'to': dt.isoformat()},
            is_reversible=True,
        )
        return Response(UnifiedPostSerializer(post).data)

    @action(detail=True, methods=['post'])
    def cancel(self, request, pk=None):
        post = self.get_object()
        if post.status in ('published', 'cancelled'):
            return Response({'detail': f'Already {post.status}'}, status=400)
        post.status = 'cancelled'
        post.save(update_fields=['status'])
        return Response(UnifiedPostSerializer(post).data)

    @action(detail=True, methods=['post'])
    def duplicate(self, request, pk=None):
        original = self.get_object()
        with transaction.atomic():
            copy = UnifiedPost.objects.create(
                client_id=original.client_id,
                created_by=request.user,
                title=(original.title or '') + ' (copy)',
                content=original.content,
                media_urls=list(original.media_urls or []),
                media_type=original.media_type,
                target_platforms=list(original.target_platforms or []),
                platform_overrides=dict(original.platform_overrides or {}),
                status='draft',
            )
            copy.media_assets.set(original.media_assets.all())
        return Response(UnifiedPostSerializer(copy).data, status=201)

    @action(detail=True, methods=['post'])
    def approve(self, request, pk=None):
        """Approve the post's current version. Body (optional): `revision`, the
        version the approver reviewed (409 `stale_revision` if it changed
        since), and `note`. A future scheduled time is kept; otherwise the
        post publishes now."""
        with transaction.atomic():
            post = UnifiedPost.objects.select_for_update().select_related('client').get(pk=self.get_object().pk)
            if post.status != 'pending_approval':
                return Response({'detail': f'Post is not pending approval (status={post.status})'}, status=400)
            try:
                mark_approved(post, actor=request.user, channel='team',
                              note=str(request.data.get('note') or '').strip()[:2000],
                              expected_revision=request.data.get('revision'))
            except StaleRevision as exc:
                return _stale_response(exc)
            if post.scheduled_at and post.scheduled_at > timezone.now():
                post.status = 'scheduled'
                post.save(update_fields=['status'])
                publish = False
            else:
                post.status = 'queued'
                post.scheduled_at = post.scheduled_at or timezone.now()
                post.save(update_fields=['status', 'scheduled_at'])
                publish = True
        if publish:
            publish_unified_post.delay(post.id)
        log_activity_for_request(
            request, post.client, action_type='post_approved',
            description=f'Approved version {post.revision_number} of a post',
            target_object_type='UnifiedPost', target_object_id=post.id,
            metadata={'revision': post.revision_number},
        )
        return Response(UnifiedPostSerializer(post).data)

    @action(detail=True, methods=['post'])
    def request_changes(self, request, pk=None):
        """Ask for changes. Body: `note` (required), `revision` (optional).
        Clears any approval; a scheduled post in a workspace that requires
        approval goes back to waiting."""
        from .calendar_planner_models import PostComment
        note = str(request.data.get('note') or '').strip()[:2000]
        if not note:
            return Response({'detail': 'Please write what should change.', 'code': 'note_required'}, status=400)
        with transaction.atomic():
            post = UnifiedPost.objects.select_for_update().select_related('client').get(pk=self.get_object().pk)
            if post.status not in ('draft', 'pending_approval', 'scheduled', 'failed'):
                return Response({'detail': f'A {post.status.replace("_", " ")} post can\'t be sent back.',
                                 'code': 'not_reviewable'}, status=400)
            try:
                check_expected_revision(post, request.data.get('revision'))
            except StaleRevision as exc:
                return _stale_response(exc)
            clear_approval(post)
            if post.client.requires_approval and post.status == 'scheduled':
                post.status = 'pending_approval'
                post.save(update_fields=['status'])
            record_event(post, 'changes_requested', revision=current_revision(post), note=note)
            PostComment.objects.create(client_id=post.client_id, unified_post=post, author=request.user,
                                       body=note, kind='changes_requested')
        log_activity_for_request(
            request, post.client, action_type='post_changes_requested',
            description='Asked for changes on a post',
            target_object_type='UnifiedPost', target_object_id=post.id,
        )
        return Response(UnifiedPostSerializer(post).data)

    @action(detail=True, methods=['post'])
    def reject(self, request, pk=None):
        """Reject and cancel the post. Body: `reason` (required)."""
        from .calendar_planner_models import PostComment
        reason = str(request.data.get('reason') or '').strip()[:2000]
        if not reason:
            return Response({'detail': 'Please give a reason.', 'code': 'reason_required'}, status=400)
        with transaction.atomic():
            post = UnifiedPost.objects.select_for_update().select_related('client').get(pk=self.get_object().pk)
            if post.status not in ('draft', 'pending_approval', 'scheduled', 'failed'):
                return Response({'detail': f'A {post.status.replace("_", " ")} post can\'t be rejected.',
                                 'code': 'not_reviewable'}, status=400)
            clear_approval(post)
            post.status = 'cancelled'
            post.save(update_fields=['status'])
            record_event(post, 'rejected', revision=current_revision(post), note=reason)
            PostComment.objects.create(client_id=post.client_id, unified_post=post, author=request.user,
                                       body=reason, kind='comment')
        log_activity_for_request(
            request, post.client, action_type='post_rejected', description='Rejected a post',
            target_object_type='UnifiedPost', target_object_id=post.id,
        )
        return Response(UnifiedPostSerializer(post).data)

    @action(detail=True, methods=['get'])
    def history(self, request, pk=None):
        """Versions, the approval event log and per-platform go-live status."""
        from .post_audit_views import post_history
        return Response(post_history(self.get_object()))

    @action(detail=True, methods=['post'])
    def add_to_queue(self, request, pk=None):
        """Snapshot this post into a QueuedItem inside the named queue."""
        post = self.get_object()
        queue_id = request.data.get('queue_id')
        if not queue_id:
            return Response({'detail': 'queue_id is required'}, status=400)
        queue = PostQueue.objects.filter(id=queue_id, client_id=post.client_id).first()
        if not queue:
            return Response({'detail': 'Queue not found in this tenant'}, status=404)
        item = QueuedItem.objects.create(
            queue=queue,
            content=post.content,
            media_urls=list(post.media_urls or []),
            sort_order=(queue.items.count() + 1),
        )
        return Response(QueuedItemSerializer(item).data, status=201)

    @action(detail=True, methods=['get'])
    def preview(self, request, pk=None):
        """Return per-platform rendered preview with character counts + warnings."""
        post = self.get_object()
        previews = {}
        for platform in (post.target_platforms or []):
            overrides = (post.platform_overrides or {}).get(platform, {}) or {}
            content = overrides.get('content', post.content) or ''
            try:
                publisher = get_publisher(platform)
                max_text = getattr(publisher, 'MAX_TEXT_LENGTH', 0) or 0
            except NotImplementedError:
                publisher = None
                max_text = 0
            previews[platform] = {
                'content':       content,
                'media_urls':    overrides.get('media_urls', post.media_urls) or [],
                'character_count': len(content),
                'max_text_length': max_text,
                'over_limit':    max_text > 0 and len(content) > max_text,
                'media_type':    overrides.get('media_type', post.media_type),
                'supported':     bool(publisher and publisher.supports(post.media_type)),
            }
        return Response({'previews': previews})


# ── Media library ─────────────────────────────────────────────────────────────
class MediaAssetViewSet(TenantScopedMixin, viewsets.ModelViewSet):
    queryset = MediaAsset.objects.all()
    serializer_class = MediaAssetSerializer
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']

    def get_queryset(self):
        qs = super().get_queryset()
        if self.request.query_params.get('folder'):
            qs = qs.filter(folder=self.request.query_params['folder'])
        if self.request.query_params.get('mime'):
            qs = qs.filter(mime_type__startswith=self.request.query_params['mime'])
        return qs

    def create(self, request, *args, **kwargs):
        client_id = self.resolved_client_id()
        if not client_id:
            return Response({'detail': 'No client context'}, status=400)

        upload = request.FILES.get('file')
        if not upload:
            return Response({'detail': 'file is required (multipart "file")'}, status=400)

        try:
            asset = media_service.upload_media(
                upload,
                client_id=client_id,
                uploaded_by_id=request.user.id,
                folder=request.data.get('folder', ''),
                alt_text=request.data.get('alt_text', ''),
                tags=request.data.getlist('tags') if hasattr(request.data, 'getlist') else (request.data.get('tags') or []),
            )
        except DjangoValidationError as e:
            return Response({'detail': ' '.join(e.messages)}, status=400)
        return Response(MediaAssetSerializer(asset).data, status=201)

    @action(detail=False, methods=['post'], parser_classes=[MultiPartParser, FormParser])
    def bulk_upload(self, request):
        client_id = self.resolved_client_id()
        if not client_id:
            return Response({'detail': 'No client context'}, status=400)
        files = request.FILES.getlist('files')
        if not files:
            return Response({'detail': 'files are required (multipart "files")'}, status=400)
        folder = request.data.get('folder', '')
        out, errors = [], []
        for f in files:
            try:
                asset = media_service.upload_media(
                    f, client_id=client_id, uploaded_by_id=request.user.id, folder=folder,
                )
                out.append(MediaAssetSerializer(asset).data)
            except DjangoValidationError as e:
                errors.append({'file': f.name, 'error': ' '.join(e.messages)})
            except Exception as e:
                logger.exception('bulk_upload failed for %s', f.name)
                errors.append({'file': f.name, 'error': str(e)})
        return Response({'created': out, 'errors': errors}, status=201 if out else 400)


# ── Queues ────────────────────────────────────────────────────────────────────
class PostQueueViewSet(TenantScopedMixin, viewsets.ModelViewSet):
    queryset = PostQueue.objects.prefetch_related('items').all()
    serializer_class = PostQueueSerializer

    @action(detail=True, methods=['post'])
    def add_items(self, request, pk=None):
        queue = self.get_object()
        items = request.data.get('items') or []
        if not isinstance(items, list) or not items:
            return Response({'detail': 'items must be a non-empty list of {content, media_urls?, hashtags?}'}, status=400)
        from django.db.models import Max
        next_order = (queue.items.aggregate(m=Max('sort_order'))['m'] or 0) + 1
        created = []
        for entry in items:
            qi = QueuedItem.objects.create(
                queue=queue,
                content=(entry or {}).get('content', ''),
                media_urls=(entry or {}).get('media_urls') or [],
                hashtags=(entry or {}).get('hashtags') or [],
                sort_order=next_order,
            )
            next_order += 1
            created.append(QueuedItemSerializer(qi).data)
        return Response({'created': created}, status=201)

    @action(detail=True, methods=['post'])
    def reorder(self, request, pk=None):
        queue = self.get_object()
        order = request.data.get('order') or []
        if not isinstance(order, list):
            return Response({'detail': 'order must be a list of item IDs in the desired order'}, status=400)
        items_by_id = {i.id: i for i in queue.items.filter(id__in=order)}
        for idx, item_id in enumerate(order, start=1):
            item = items_by_id.get(int(item_id))
            if item:
                item.sort_order = idx
                item.save(update_fields=['sort_order'])
        return Response({'ok': True, 'reordered': len(items_by_id)})

    @action(detail=True, methods=['post'])
    def pause(self, request, pk=None):
        queue = self.get_object()
        queue.is_active = False
        queue.save(update_fields=['is_active'])
        return Response({'is_active': False})

    @action(detail=True, methods=['post'])
    def resume(self, request, pk=None):
        queue = self.get_object()
        queue.is_active = True
        queue.save(update_fields=['is_active'])
        return Response({'is_active': True})


# ── Preflight ─────────────────────────────────────────────────────────────────
# Media types that publish an uploaded file, and the fewest items each needs.
_MEDIA_MINIMUM = {'image': 1, 'video': 1, 'reel': 1, 'story': 1, 'carousel': 2}


def _int_or_none(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _asset_ids(media_urls) -> list:
    """The MediaAsset ids referenced as `asset:<id>` in a media_urls list."""
    out = []
    for u in media_urls or []:
        if isinstance(u, str) and u.startswith('asset:'):
            i = _int_or_none(u.split(':', 1)[1])
            if i is not None:
                out.append(i)
    return out


def _media_errors(media_type: str, media_urls: list, assets_by_id: dict) -> list:
    """Problems publishing would hit with these media_urls.

    Mirrors orchestrator._resolve_media_urls: an `asset:<id>` this workspace
    doesn't own is silently dropped there, and anything that isn't an http(s)
    URL can't be fetched by the platform.
    """
    errors = []
    usable = 0
    for u in media_urls:
        if isinstance(u, str) and u.startswith('asset:'):
            i = _int_or_none(u.split(':', 1)[1])
            if i is None or i not in assets_by_id:
                errors.append(f'Media {u!r} was not found in this workspace')
            else:
                usable += 1
        elif isinstance(u, str) and u.lower().startswith(('https://', 'http://')):
            usable += 1
        else:
            errors.append(f'Media {str(u)[:80]!r} is not a URL or an uploaded file')
    minimum = _MEDIA_MINIMUM.get(media_type, 0)
    if usable < minimum:
        if media_type == 'carousel':
            errors.append(f'A carousel needs at least {minimum} images or videos (has {usable})')
        else:
            errors.append(f'A {media_type} post needs an image or video attached')
    return errors


class PreflightCheckView(APIView):
    """
    POST: validate a draft post against each target platform's rules
    BEFORE publishing. Returns `{ok, platforms: {platform: {ok, errors, warnings}}}`.

    Body: same shape as a UnifiedPost (content, media_type, target_platforms,
          media_urls, media_assets, platform_overrides). No DB writes.
    """
    def post(self, request):
        data = request.data or {}
        content = (data.get('content') or '')
        media_type = (data.get('media_type') or 'text').lower()
        media_urls = data.get('media_urls') or []
        media_asset_ids = data.get('media_assets') or []
        targets = [str(p).lower() for p in (data.get('target_platforms') or [])]
        overrides = data.get('platform_overrides') or {}

        if not isinstance(media_urls, list):
            media_urls = [media_urls]
        if not isinstance(media_asset_ids, list):
            media_asset_ids = [media_asset_ids]

        # Resolve referenced MediaAssets within this tenant for size/format
        # checks: the ids sent in media_assets plus every `asset:<id>` entry in
        # media_urls (the global list and each platform override), because
        # that list is what publishing actually uses.
        client_id = self._resolve_client_id(request, data)
        referenced = set(_asset_ids(media_urls))
        for o in overrides.values():
            if isinstance(o, dict) and isinstance(o.get('media_urls'), list):
                referenced.update(_asset_ids(o['media_urls']))
        wanted = referenced | {i for i in (_int_or_none(x) for x in media_asset_ids) if i is not None}
        assets_by_id = {}
        if wanted and client_id:
            assets_by_id = {a.id: a for a in MediaAsset.objects.filter(id__in=wanted, client_id=client_id)}

        results = {}
        any_block = False
        for platform in targets:
            o = overrides.get(platform, {}) or {}
            p_content    = o.get('content', content)
            p_media_type = o.get('media_type', media_type)
            p_media_urls = o.get('media_urls', media_urls)
            if not isinstance(p_media_urls, list):
                p_media_urls = [p_media_urls]

            errors, warnings = [], []
            errors.extend(_media_errors(p_media_type, p_media_urls, assets_by_id))

            # Capability + text length
            try:
                publisher = get_publisher(platform)
                max_text  = getattr(publisher, 'MAX_TEXT_LENGTH', 0) or 0
                if not publisher.supports(p_media_type):
                    errors.append(f'{platform} does not support media_type={p_media_type}')
                if max_text and p_content and len(p_content) > max_text:
                    errors.append(f'Text exceeds {platform} max ({len(p_content)}/{max_text})')
            except NotImplementedError:
                errors.append(f'No publisher available for {platform}')
                results[platform] = {'ok': False, 'errors': errors, 'warnings': warnings}
                any_block = True
                continue

            # Per-asset platform validation: this platform's media plus any
            # assets sent in media_assets.
            platform_asset_ids = set(_asset_ids(p_media_urls)) | {
                i for i in (_int_or_none(x) for x in media_asset_ids) if i is not None}
            assets = [assets_by_id[i] for i in sorted(platform_asset_ids) if i in assets_by_id]
            for asset in assets:
                vr = media_service.validate_for_platform(asset, platform, p_media_type)
                if vr.errors:
                    errors.extend([f'asset#{asset.id}: {e}' for e in vr.errors])
                if vr.warnings:
                    warnings.extend([f'asset#{asset.id}: {w}' for w in vr.warnings])

            # Active credential check
            if client_id:
                has_cred = PlatformCredential.objects.filter(
                    client_id=client_id, platform=platform, is_active=True,
                ).exists()
                if not has_cred:
                    errors.append(f'No active {platform} credential — connect first')

            ok = not errors
            if not ok:
                any_block = True
            results[platform] = {'ok': ok, 'errors': errors, 'warnings': warnings}

        return Response({'ok': not any_block, 'platforms': results})

    def _resolve_client_id(self, request, data) -> Optional[int]:
        try:
            profile = request.user.profile
        except Exception:
            return None
        if profile.role == 'superadmin':
            cid = request.query_params.get('client_id') or data.get('client')
            try:
                return int(cid) if cid else None
            except (TypeError, ValueError):
                return None
        if profile.role == 'staff':
            cid = request.query_params.get('client_id') or data.get('client')
            try:
                cid = int(cid) if cid else None
            except (TypeError, ValueError):
                return None
            if cid and profile.assigned_clients.filter(id=cid).exists():
                return cid
            return None
        return profile.client_id
