# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""Action handlers — capture_lead, tag_contact, send_email, webhook, assign_segment, crm_push."""
from __future__ import annotations

from django.db.models import F

from ...models import Lead


# Standard fields lifted from variables when present. Anything else dumps
# into Lead.custom_fields so a flow-author can collect arbitrary data.
_STANDARD_FIELDS = ('name', 'email', 'phone', 'interest', 'budget', 'location')


def handle_capture_lead(executor, node):
    """Materialize a Lead row from the conversation's collected variables.

    `node.data` may include:
        field_map: {lead_field: variable_name}    — explicit mapping override
        tags:      ['hot', 'real_estate']         — extra tags to apply
    """
    data = node.get('data') or {}
    field_map = data.get('field_map') or {}
    tags = list(data.get('tags') or [])

    variables = dict(executor.variables or {})
    contact = executor.contact
    flow = executor.flow
    conv = executor.conversation

    # Resolve the canonical fields (explicit mapping wins; otherwise key by name)
    def _pick(key: str, fallback: str = ''):
        var_name = field_map.get(key, key)
        return str(variables.get(var_name) or fallback)

    name     = _pick('name', contact.name)
    phone    = _pick('phone', contact.real_phone)   # '' on Telegram
    email    = _pick('email', contact.email)
    interest = _pick('interest', '')
    budget   = _pick('budget', '')
    location = _pick('location', '')

    # Custom fields = everything in `variables` that's not engine-internal
    # and not already promoted to a standard column.
    promoted = {field_map.get(k, k) for k in _STANDARD_FIELDS}
    custom = {
        k: v for k, v in variables.items()
        if not k.startswith('_') and k not in promoted
    }

    lead = create_lead(
        client=executor.client, contact=contact, conversation=conv, flow=flow,
        fields={'name': name, 'phone': phone, 'email': email, 'interest': interest,
                'budget': budget, 'location': location},
        custom_fields=custom, tags=tags,
    )

    executor.log_step(node, direction='system', payload={
        'lead_id': lead.id,
        'standard_fields_set': sorted([k for k, v in {
            'name': name, 'email': email, 'phone': phone,
            'interest': interest, 'budget': budget, 'location': location,
        }.items() if v]),
        'custom_field_count': len(custom),
    })
    return executor.advance_to_next(node['id'])


def create_lead(*, client, contact, conversation, flow=None, fields: dict,
                custom_fields: dict | None = None, tags: list | None = None,
                source: str = 'bot') -> Lead:
    """Create a Lead for `contact` in `client` and do everything that goes
    with it: link it to the conversation, bump the flow / CTWA counters, push
    it to Meta CAPI, notify the team and publish `lead.captured`.

    Shared by the `capture_lead` node and the AI agent's capture_lead tool.
    The caller has already resolved the field values; `source_channel`
    always comes from the contact.
    """
    tm = (conversation.trigger_metadata if conversation else None) or {}
    email = str(fields.get('email') or '')

    lead = Lead.objects.create(
        client_id=client.id,
        contact=contact,
        source_flow=flow,
        source_conversation=conversation,
        name=str(fields.get('name') or '')[:200],
        phone=str(fields.get('phone') or '')[:30],
        email=email if '@' in email else '',
        interest=str(fields.get('interest') or '')[:200],
        budget=str(fields.get('budget') or '')[:100],
        location=str(fields.get('location') or '')[:200],
        custom_fields=custom_fields or {},
        source_ad_id=str(tm.get('ad_id') or '')[:100],
        source_ad_name=str(tm.get('ad_name') or '')[:200],
        source_campaign_id=str(tm.get('campaign_id') or '')[:100],
        source_campaign_name=str(tm.get('campaign_name') or '')[:200],
        source_adset_id=str(tm.get('adset_id') or '')[:100],
        source_channel=getattr(contact, 'channel', '') or 'whatsapp',
        tags=list(tags or []),
    )

    if conversation is not None:
        conversation.lead = lead
        conversation.lead_captured = True
        conversation.save(update_fields=['lead', 'lead_captured'])

    # Bump flow + ctwa-campaign denormalised counters
    if flow:
        type(flow).objects.filter(pk=flow.pk).update(
            total_leads_captured=F('total_leads_captured') + 1,
        )
    if tm.get('ctwa_campaign_id'):
        from ...models import CTWACampaign
        CTWACampaign.objects.filter(pk=tm['ctwa_campaign_id'], client_id=client.id).update(
            total_leads=F('total_leads') + 1,
        )

    try:
        from ...meta_capi_tasks import push_capi_lead
        push_capi_lead.delay(lead.id)
    except Exception:
        # Never let CAPI break lead capture
        pass

    try:
        _notify_lead_captured(client, contact, conversation, flow, lead)
    except Exception:
        pass

    try:
        from ...events.publisher import EventPublisher
        EventPublisher.publish(
            'lead.captured',
            client=lead.client,
            actor=None,  # bot capture has no human actor
            actor_type='system',
            payload={'lead_id': lead.id, 'source': source},
        )
    except Exception:
        pass
    return lead


def _notify_lead_captured(client, contact, conversation, flow, lead) -> None:
    """Fan a 'bot_lead_captured' event to the lead's assignee, falling back to
    the workspace owner. The dispatcher writes the in-app row + emails (when
    the user has email enabled for this event)."""
    from django.conf import settings
    from ...notification_dispatcher import dispatch as dispatch_notification

    recipient = lead.assigned_to or getattr(client, 'owner_user', None)
    if not recipient:
        return

    frontend = getattr(settings, 'FRONTEND_URL', 'http://localhost:3000')
    contact_label = lead.name or lead.phone or contact.display_label
    origin = flow.name if flow else 'The AI agent'

    dispatch_notification(
        recipient,
        event_type='bot_lead_captured',
        title=f'New lead: {contact_label}',
        body=(f'{origin} just captured a lead from '
              f'{lead.source_campaign_name or ("Telegram" if contact.channel == "telegram" else "an ad")}. '
              f'Quality score: {lead.quality_score}.'),
        data={
            'kind': 'bot_lead_captured',
            'lead_id': lead.id,
            'flow_id': flow.id if flow else None,
            'conversation_id': conversation.id if conversation else None,
        },
        cta_url=f'{frontend}/admin/leads/{lead.id}',
        cta_label='Open lead',
        email_subject=f'[Social Stats] New lead: {contact_label}',
    )


# ─────────────────────────────────────────────────────────────────────────────
def handle_tag_contact(executor, node):
    """Add (or remove) tags on the WhatsAppContact.

    data: { tags: [...], remove: bool }
    Tags are interpolated through the renderer so {{interest}} works.
    """
    from ..templates import render
    data = node.get('data') or {}
    tags_in = data.get('tags') or []
    if isinstance(tags_in, str):
        tags_in = [tags_in]
    rendered = [render(str(t), executor.variables).strip() for t in tags_in if t]
    rendered = [t for t in rendered if t]

    contact = executor.contact
    current = list(contact.tags or [])
    if data.get('remove'):
        current = [t for t in current if t not in rendered]
    else:
        for t in rendered:
            if t not in current:
                current.append(t)
    contact.tags = current
    contact.save(update_fields=['tags'])

    executor.log_step(node, direction='system', payload={'tags_after': current, 'mode': 'remove' if data.get('remove') else 'add'})
    return executor.advance_to_next(node['id'])


def handle_send_email(executor, node):
    """Send a transactional email — typically used to notify the agency about a fresh lead."""
    from django.conf import settings
    from django.core.mail import send_mail
    from ..templates import render

    data = node.get('data') or {}
    to_raw = data.get('to') or ''
    if isinstance(to_raw, list):
        recipients = [render(str(t), executor.variables) for t in to_raw if t]
    else:
        recipients = [render(str(t), executor.variables).strip() for t in (to_raw or '').split(',') if t.strip()]
    recipients = [r for r in recipients if r and '@' in r]
    if not recipients:
        executor.log_step(node, direction='system', payload={'error': 'send_email no valid recipients'})
        return executor.advance_to_next(node['id'])

    subject = render(data.get('subject', 'New lead'), executor.variables)[:200]
    body    = render(data.get('body', ''), executor.variables)
    html    = render(data.get('html', ''), executor.variables) or None
    from_email = data.get('from_email') or getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@example.com')

    try:
        send_mail(subject, body, from_email, recipients, html_message=html, fail_silently=True)
    except Exception as e:  # noqa: BLE001
        executor.log_step(node, direction='system', payload={'error': f'send_email failed: {e}'})
        return executor.advance_to_next(node['id'])

    executor.log_step(node, direction='system', payload={
        'recipients': recipients, 'subject': subject,
    })
    return executor.advance_to_next(node['id'])


def handle_webhook(executor, node):
    """POST conversation snapshot to an external URL — used for CRM push, Slack
    notifications, custom integrations.

    data: {
        url, method ('POST'|'GET'), headers: {...},
        body_template (rendered), include_variables: bool, timeout: 5,
    }

    the actual HTTP call runs in `bot_webhook_dispatch` (Celery
    task with exponential backoff retry). The flow advances on the
    `success` branch immediately — failure-branch routing is handled by
    the task itself when retries are exhausted, by appending a `_webhook_failed`
    step row that the audit page surfaces.
    """
    from ..templates import render

    data = node.get('data') or {}
    url = render(str(data.get('url') or ''), executor.variables).strip()
    if not url:
        executor.log_step(node, direction='system', payload={'error': 'webhook missing url'})
        return executor.advance_to_next(node['id'], branch='failure')

    from ...security.ssrf import check_url, UnsafeURLError
    try:
        check_url(url)
    except UnsafeURLError as e:
        executor.log_step(node, direction='system', payload={
            'error': f'webhook url blocked by SSRF policy: {e}', 'url': url,
        })
        return executor.advance_to_next(node['id'], branch='failure')

    method = (data.get('method') or 'POST').upper()
    headers = {'Content-Type': 'application/json', **(data.get('headers') or {})}
    timeout = int(data.get('timeout') or 5)

    body = {}
    if data.get('include_variables', True):
        body['variables'] = {k: v for k, v in (executor.variables or {}).items() if not k.startswith('_')}
    body['conversation_id'] = executor.conversation.id
    body['flow_id']         = executor.flow.id if executor.flow else None
    body['contact'] = {'phone': executor.contact.real_phone, 'name': executor.contact.name,
                       'channel': executor.contact.channel, 'username': executor.contact.username}
    if data.get('body_template'):
        body['custom_body'] = render(str(data['body_template']), executor.variables)

    # Hand off the actual delivery to Celery so the bot doesn't block on a slow
    # third-party endpoint and so we get retry-with-backoff for free.
    try:
        from ...bot_webhook_tasks import dispatch_webhook
        dispatch_webhook.delay(
            conversation_id=executor.conversation.id,
            node_id=node['id'],
            url=url, method=method,
            headers=headers, body=body, timeout=timeout,
        )
        executor.log_step(node, direction='system', payload={
            'url': url, 'method': method, 'queued': True,
        })
    except Exception as e:  # noqa: BLE001
        executor.log_step(node, direction='system', payload={
            'url': url, 'method': method, 'queued': False, 'error': str(e),
        })

    # Always take the `success` branch up-front — webhook results are async.
    # Flows that need to block on the response should use a wait_delay node.
    return executor.advance_to_next(node['id'], branch='success')


# ─────────────────────────────────────────────────────────────────────────────
def handle_assign_segment(executor, node):
    """Add (or remove) the contact to a WhatsApp contact list of this workspace.

    data: { list_id | list_name, create_if_missing: bool (default True), remove: bool }
    """
    from ...models import WhatsAppContactList
    from ..templates import render

    data = node.get('data') or {}
    client_id = executor.client.id
    lists = WhatsAppContactList.objects.filter(client_id=client_id)   # tenant-scoped
    target = None
    if data.get('list_id'):
        target = lists.filter(pk=data['list_id']).first()
    name = render(str(data.get('list_name') or ''), executor.variables).strip()[:200]
    if not target and name:
        target = lists.filter(name__iexact=name).first()
        if not target and data.get('create_if_missing', True) and not data.get('remove'):
            target = WhatsAppContactList.objects.create(
                client_id=client_id, name=name, description='Created by a bot flow',
            )
    if not target:
        executor.log_step(node, direction='system', payload={'error': 'assign_segment: list not found'})
        return executor.advance_to_next(node['id'])

    if data.get('remove'):
        target.contacts.remove(executor.contact)
    else:
        target.contacts.add(executor.contact)
    executor.log_step(node, direction='system', payload={
        'list_id': target.id, 'list_name': target.name,
        'mode': 'remove' if data.get('remove') else 'add',
    })
    return executor.advance_to_next(node['id'])


_CRM_DEFAULT_FIELDS = {
    'name': '{{name}}', 'phone': '{{phone}}', 'email': '{{email}}',
    'interest': '{{interest}}', 'budget': '{{budget}}', 'location': '{{location}}',
}


def handle_crm_push(executor, node):
    """Push the lead to a CRM endpoint: a webhook with a field mapping.

    data: {
        url, method ('POST'), headers: {...},
        field_map: {crm_field: '{{variable}}' | literal},   # default: standard lead fields
        include_source: bool (default True),                # ad / campaign / flow ids
        timeout: 5,
    }
    The body is a flat JSON object keyed by the CRM's field names. Delivery is
    asynchronous with retries (bot_webhook_tasks.dispatch_webhook); the flow
    continues on `success`, or `failure` when the URL is missing or blocked.
    """
    from ..templates import render

    data = node.get('data') or {}
    url = render(str(data.get('url') or ''), executor.variables).strip()
    if not url:
        executor.log_step(node, direction='system', payload={'error': 'crm_push missing url'})
        return executor.advance_to_next(node['id'], branch='failure')

    from ...security.ssrf import check_url, UnsafeURLError
    try:
        check_url(url)
    except UnsafeURLError as e:
        executor.log_step(node, direction='system', payload={
            'error': f'crm_push url blocked by SSRF policy: {e}',
        })
        return executor.advance_to_next(node['id'], branch='failure')

    # Fallbacks for the standard fields come from the contact record.
    contact = executor.contact
    variables = {'phone': contact.real_phone, 'name': contact.name, 'email': contact.email,
                 **{k: v for k, v in (executor.variables or {}).items() if v not in (None, '')}}
    field_map = data.get('field_map') or _CRM_DEFAULT_FIELDS
    body = {}
    for crm_field, source in field_map.items():
        if not crm_field:
            continue
        value = render(str(source), variables) if isinstance(source, str) else source
        if value not in (None, ''):
            body[str(crm_field)] = value
    if data.get('include_source', True):
        tm = executor.conversation.trigger_metadata or {}
        body['source'] = {
            'channel': contact.channel or 'whatsapp',
            'flow_id': executor.flow.id if executor.flow else None,
            'conversation_id': executor.conversation.id,
            'ad_id': tm.get('ad_id', ''),
            'campaign_id': tm.get('campaign_id', ''),
        }

    method = (data.get('method') or 'POST').upper()
    headers = {'Content-Type': 'application/json', **(data.get('headers') or {})}
    try:
        from ...bot_webhook_tasks import dispatch_webhook
        dispatch_webhook.delay(
            conversation_id=executor.conversation.id, node_id=node['id'],
            url=url, method=method, headers=headers, body=body,
            timeout=int(data.get('timeout') or 5),
        )
        queued, error = True, ''
    except Exception as e:  # noqa: BLE001
        queued, error = False, str(e)
    # Field names only — never header values (they usually hold the CRM API key).
    executor.log_step(node, direction='system', payload={
        'url': url, 'method': method, 'queued': queued,
        'fields': sorted(k for k in body if k != 'source'),
        **({'error': error} if error else {}),
    })
    return executor.advance_to_next(node['id'], branch='success')
