/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * HandoffQueuePage
 *
 * Per-user inbox of bot and AI agent conversations (WhatsApp and Telegram)
 * that were handed off to a person. "Show unassigned" adds any handoff in the
 * workspace nobody has picked up yet; the channel filter narrows to one app.
 *
 * Auto-refreshes every 8s — the queue is meant to feel "live" but we don't
 * want to hammer the API.
 */
import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Inbox, ChevronRight, Sparkles, Bot } from 'lucide-react';

import PageContainer from '../../components/layout/PageContainer';
import PageHeader from '../../components/layout/PageHeader';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ChannelBadge, { CHANNEL_FILTER_OPTIONS, contactDisplayName } from '../../components/ui/ChannelBadge';
import EmptyState from '../../components/ui/EmptyState';
import Select from '../../components/ui/Select';
import Switch from '../../components/ui/Switch';
import { conversationSource } from './BotConversationsPage';
import { botConversationAPI } from '../../services/api';
import toast from '../../components/ui/toast';


export default function HandoffQueuePage() {
  const [items, setItems]                   = useState([]);
  const [loading, setLoading]               = useState(true);
  const [includeUnassigned, setUnassigned]  = useState(false);
  const [channel, setChannel]               = useState('');

  const load = useCallback((silent = false) => {
    if (!silent) setLoading(true);
    const params = { include_unassigned: includeUnassigned ? '1' : '0' };
    if (channel) params.channel = channel;
    botConversationAPI.handoffQueue(params)
      .then((r) => setItems(r.data?.results || []))
      .catch(() => { if (!silent) toast.error('Could not load handoff queue'); })
      .finally(() => setLoading(false));
  }, [includeUnassigned, channel]);

  useEffect(() => { load(false); }, [load]);

  // Live-refresh every 8s (silent — no spinner)
  useEffect(() => {
    const t = setInterval(() => load(true), 8000);
    return () => clearInterval(t);
  }, [load]);

  let body;
  if (loading) {
    body = <Card><p className="table-muted">Loading…</p></Card>;
  } else if (items.length === 0) {
    body = (
      <EmptyState
        icon={Inbox}
        title="Inbox zero"
        description={includeUnassigned
          ? 'No handoffs are waiting in your workspace right now.'
          : 'No conversations are assigned to you. Turn on "Show unassigned" to see open handoffs.'}
      />
    );
  } else {
    body = (
      <ul className="handoff-list">
        {items.map((c) => <Row key={c.id} conv={c} />)}
      </ul>
    );
  }

  return (
    <PageContainer width="md">
      <PageHeader
        title="Handoff queue"
        subtitle="Conversations where a bot flow or the AI agent passed the chat to a person. Refreshes every 8 seconds."
        actions={<Button variant="secondary" icon={RefreshCw} onClick={() => load(false)}>Refresh</Button>}
      />
      <div style={{ display: 'grid', gap: 16 }}>
        <Card padding="sm">
          <div className="filter-row">
            <div className="filter-row__grow">
              <Switch label="Show unassigned" checked={includeUnassigned}
                onChange={(e) => setUnassigned(e.target.checked)} />
            </div>
            <Select aria-label="Channel" options={CHANNEL_FILTER_OPTIONS} value={channel}
              onChange={setChannel} fullWidth={false} className="filter-row__select" />
          </div>
        </Card>
        {body}
      </div>
    </PageContainer>
  );
}


function waitLabel(minsAgo) {
  return minsAgo < 60 ? `${minsAgo}m ago` : `${Math.round(minsAgo / 60)}h ago`;
}

function waitVariant(minsAgo) {
  if (minsAgo <= 5) return 'success';
  if (minsAgo <= 30) return 'warning';
  return 'default';
}

function Row({ conv }) {
  const at = conv.handed_off_at || conv.ended_at;
  const minsAgo = at ? Math.max(1, Math.round((Date.now() - new Date(at).getTime()) / 60000)) : null;
  const channel = conv.contact_channel || 'whatsapp';

  return (
    <li>
      <Link to={`/admin/conversations/${conv.id}`} className="handoff-row">
        <ChannelBadge channel={channel} showLabel={false} size="md" />
        <div className="handoff-row__text">
          <div className="handoff-row__name">{contactDisplayName(conv)}</div>
          <div className="table-badges">
            <span className="table-muted"><Bot size={11} aria-hidden="true" /> {conversationSource(conv)}</span>
            {conv.lead && <Badge size="sm" variant="success"><Sparkles size={10} aria-hidden="true" /> Lead captured</Badge>}
            {!conv.handed_off_to_user && <Badge size="sm" variant="warning">Unassigned</Badge>}
          </div>
        </div>
        {minsAgo && <Badge size="sm" variant={waitVariant(minsAgo)}>{waitLabel(minsAgo)}</Badge>}
        <ChevronRight size={16} aria-hidden="true" className="handoff-row__chevron" />
      </Link>
    </li>
  );
}
