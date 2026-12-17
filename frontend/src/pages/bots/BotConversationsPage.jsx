/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * BotConversationsPage — list of every BotConversation (active + ended):
 * flow runs and AI agent chats, on WhatsApp and Telegram.
 *
 * Filters: search, status, flow, channel, has-lead. Click a row → detail page.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  MessageSquare, RefreshCw, Bot, Sparkles, CheckCircle2, AlertTriangle, UserCheck, Clock,
} from 'lucide-react';

import PageContainer from '../../components/layout/PageContainer';
import PageHeader from '../../components/layout/PageHeader';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ChannelBadge, { CHANNEL_FILTER_OPTIONS, contactDisplayName } from '../../components/ui/ChannelBadge';
import Checkbox from '../../components/ui/Checkbox';
import DataTable from '../../components/ui/DataTable';
import Input from '../../components/ui/Input';
import Select from '../../components/ui/Select';
import { botConversationAPI, botAPI } from '../../services/api';
import toast from '../../components/ui/toast';

export const STATUS_META = {
  active:     { label: 'Active',     variant: 'success', icon: Sparkles },
  completed:  { label: 'Completed',  variant: 'success', icon: CheckCircle2 },
  abandoned:  { label: 'Abandoned',  variant: 'default', icon: Clock },
  handed_off: { label: 'Handed off', variant: 'info',    icon: UserCheck },
  failed:     { label: 'Failed',     variant: 'danger',  icon: AlertTriangle },
  exited:     { label: 'Exited',     variant: 'default', icon: Clock },
};

/** The "Flow" column: the flow's name, or "AI agent" for agent chats. */
export function conversationSource(c) {
  if (c.triggered_via === 'ai_agent') return 'AI agent';
  return c.flow_name || '(deleted flow)';
}

export function StatusBadge({ status }) {
  const meta = STATUS_META[status] || STATUS_META.active;
  const Icon = meta.icon;
  return (
    <Badge variant={meta.variant} size="sm">
      <Icon size={10} aria-hidden="true" /> {meta.label}
    </Badge>
  );
}

export function ContactCell({ row, to }) {
  const channel = row.contact_channel || 'whatsapp';
  const name = contactDisplayName(row);
  return (
    <div className="contact-cell">
      <ChannelBadge channel={channel} showLabel={false} size="sm" />
      <div className="contact-cell__text">
        {to ? <Link to={to} className="contact-cell__name">{name}</Link> : <span className="contact-cell__name">{name}</span>}
        {channel !== 'telegram' && row.contact_phone && row.contact_phone !== name && (
          <code className="contact-cell__sub">{row.contact_phone}</code>
        )}
      </div>
    </div>
  );
}

const STATUS_OPTIONS = [{ value: '', label: 'All statuses' },
  ...Object.entries(STATUS_META).map(([value, m]) => ({ value, label: m.label }))];

export default function BotConversationsPage() {
  const navigate = useNavigate();
  const [convs,    setConvs]    = useState([]);
  const [flows,    setFlows]    = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [filters,  setFilters]  = useState({ status: '', flow: '', channel: '', q: '', lead_captured: false });

  function load() {
    setLoading(true);
    const params = {};
    if (filters.status)        params.status = filters.status;
    if (filters.flow)          params.flow = filters.flow;
    if (filters.channel)       params.channel = filters.channel;
    if (filters.q)             params.q = filters.q;
    if (filters.lead_captured) params.lead_captured = '1';
    botConversationAPI.list(params)
      .then((r) => setConvs(r.data?.results || r.data || []))
      .catch(() => toast.error('Could not load conversations'))
      .finally(() => setLoading(false));
  }
  useEffect(load, [filters.status, filters.flow, filters.channel, filters.lead_captured]); // eslint-disable-line
  useEffect(() => {
    botAPI.list({}).then((r) => setFlows(r.data?.results || r.data || [])).catch(() => {});
  }, []);
  // Search debounce
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [filters.q]); // eslint-disable-line

  const stats = useMemo(() => {
    const out = { active: 0, completed: 0, abandoned: 0, handed_off: 0, leads: 0 };
    for (const c of convs) {
      out[c.status] = (out[c.status] || 0) + 1;
      if (c.lead_captured) out.leads += 1;
    }
    return out;
  }, [convs]);

  const set = (patch) => setFilters((f) => ({ ...f, ...patch }));
  const flowOptions = [{ value: '', label: 'All flows' }, ...flows.map((f) => ({ value: String(f.id), label: f.name }))];

  const columns = [
    { key: 'contact', header: 'Contact', accessor: (c) => contactDisplayName(c),
      render: (c) => <ContactCell row={c} to={`/admin/conversations/${c.id}`} /> },
    { key: 'flow', header: 'Flow', accessor: conversationSource,
      render: (c) => (c.triggered_via === 'ai_agent'
        ? <Badge variant="brand" size="sm"><Sparkles size={10} aria-hidden="true" /> AI agent</Badge>
        : <span className="table-muted">{conversationSource(c)}</span>) },
    { key: 'triggered', header: 'Triggered', accessor: (c) => c.triggered_via,
      render: (c) => <Badge size="sm">{c.triggered_via.replace(/_/g, ' ')}</Badge> },
    { key: 'status', header: 'Status', accessor: (c) => c.status,
      render: (c) => (
        <span className="table-badges">
          <StatusBadge status={c.status} />
          {c.ai_takeover_active && c.triggered_via !== 'ai_agent' && <Badge variant="brand" size="sm">AI</Badge>}
        </span>
      ) },
    { key: 'lead', header: 'Lead', accessor: (c) => (c.lead_captured ? 1 : 0),
      render: (c) => (c.lead_captured
        ? <Link to={`/admin/leads/${c.lead}`} className="table-link-success"><Bot size={11} aria-hidden="true" /> Captured</Link>
        : <span className="table-muted">—</span>) },
    { key: 'started', header: 'Started', accessor: (c) => c.started_at,
      render: (c) => <span className="table-muted">{c.started_at ? new Date(c.started_at).toLocaleString() : '—'}</span> },
  ];

  return (
    <PageContainer width="lg">
      <PageHeader
        title="Bot conversations"
        subtitle="Every session that's run through your bot flows or the AI agent, on WhatsApp and Telegram."
        actions={<Button variant="secondary" icon={RefreshCw} onClick={load}>Refresh</Button>}
      />

      <div style={{ display: 'grid', gap: 16 }}>
        <div className="stat-strip">
          <MiniStat label="Active"     n={stats.active} />
          <MiniStat label="Completed"  n={stats.completed} />
          <MiniStat label="Abandoned"  n={stats.abandoned} />
          <MiniStat label="Handed off" n={stats.handed_off} />
          <MiniStat label="With lead"  n={stats.leads} />
        </div>

        <Card padding="sm">
          <div className="filter-row">
            <div className="filter-row__grow">
              <Input type="search" aria-label="Search by contact" placeholder="Search by name or @username…"
                value={filters.q} onChange={(e) => set({ q: e.target.value })} />
            </div>
            <Select aria-label="Status" options={STATUS_OPTIONS} value={filters.status} onChange={(v) => set({ status: v })} fullWidth={false} className="filter-row__select" />
            <Select aria-label="Flow" options={flowOptions} value={filters.flow} onChange={(v) => set({ flow: v })} fullWidth={false} className="filter-row__select" />
            <Select aria-label="Channel" options={CHANNEL_FILTER_OPTIONS} value={filters.channel} onChange={(v) => set({ channel: v })} fullWidth={false} className="filter-row__select" />
            <Checkbox label="Lead captured" checked={filters.lead_captured}
              onChange={(e) => set({ lead_captured: e.target.checked })} />
          </div>
        </Card>

        <DataTable
          columns={columns}
          rows={convs}
          loading={loading}
          onRowClick={(c) => navigate(`/admin/conversations/${c.id}`)}
          emptyState={{
            icon: MessageSquare,
            title: 'No conversations yet',
            description: 'Once your bot flows or the AI agent answer someone, every session shows up here.',
          }}
        />
      </div>
    </PageContainer>
  );
}

function MiniStat({ label, n }) {
  return (
    <Card padding="sm">
      <div className="mini-stat__value">{n}</div>
      <div className="mini-stat__label">{label}</div>
    </Card>
  );
}
