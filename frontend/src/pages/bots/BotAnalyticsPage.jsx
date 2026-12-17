/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * BotAnalyticsPage — per-flow funnel & drop-off analytics.
 *
 * Layout:
 *   - Flow, channel (WhatsApp / Telegram / all) and period pickers
 *   - KPI cards (triggered / completed / handed-off / leads / rates)
 *   - "By channel" breakdown (always both channels, ignores the channel filter)
 *   - Funnel chart (success_funnel — visit count per node, biggest first)
 *   - Node funnel table, Click-to-WhatsApp ad funnel (WhatsApp only)
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell,
} from 'recharts';
import { Sparkles, ChevronRight } from 'lucide-react';

import PageContainer from '../../components/layout/PageContainer';
import PageHeader from '../../components/layout/PageHeader';
import Alert from '../../components/ui/Alert';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ChannelBadge, { CHANNEL_FILTER_OPTIONS } from '../../components/ui/ChannelBadge';
import EmptyState from '../../components/ui/EmptyState';
import Select from '../../components/ui/Select';
import { botAPI } from '../../services/api';
import { getNodeMeta } from '../../components/bot/nodeCatalog';
import toast from '../../components/ui/toast';

const PERIOD_OPTIONS = [
  { value: '', label: 'All time' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
];

export default function BotAnalyticsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [flows,    setFlows]    = useState([]);
  const [flow,     setFlow]     = useState(null);
  const [data,     setData]     = useState(null);
  const [loading,  setLoading]  = useState(true);
  const [days,     setDays]     = useState('');   // '' = all time
  const [channel,  setChannel]  = useState(params.get('channel') || '');   // '' = every channel

  // Resolve flow id: route param wins, else query param, else first available
  useEffect(() => {
    botAPI.list({}).then((r) => {
      const fs = r.data?.results || r.data || [];
      setFlows(fs);
      if (id) {
        // already routed to a specific flow
      } else if (params.get('flow')) {
        navigate(`/admin/bot-flows/${params.get('flow')}/analytics`, { replace: true });
      } else if (fs.length > 0) {
        navigate(`/admin/bot-flows/${fs[0].id}/analytics`, { replace: true });
      } else {
        setLoading(false);
      }
    }).catch(() => setLoading(false));
  }, []); // eslint-disable-line

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    const q = {};
    if (days) q.days = days;
    if (channel) q.channel = channel;
    Promise.all([botAPI.get(id), botAPI.analytics(id, Object.keys(q).length ? q : undefined)])
      .then(([fr, ar]) => { setFlow(fr.data); setData(ar.data); })
      .catch(() => toast.error('Could not load analytics'))
      .finally(() => setLoading(false));
  }, [id, days, channel]);

  const nodesById = useMemo(() => {
    const m = {};
    (flow?.nodes || []).forEach((n) => { m[n.id] = n; });
    return m;
  }, [flow]);

  const funnelRows = useMemo(() => {
    const rows = (data?.success_funnel || []).map(([nodeId, count]) => {
      const n = nodesById[nodeId];
      const meta = getNodeMeta(n?.type || 'unknown');
      return {
        nodeId,
        node_type: n?.type || 'unknown',
        label: meta.label || n?.type || nodeId,
        color: meta.color || 'var(--brand-primary)',
        count,
      };
    });
    // Sort by count desc — biggest funnel step first
    return rows.sort((a, b) => b.count - a.count);
  }, [data, nodesById]);

  const flowOptions = flows.map((f) => ({ value: String(f.id), label: `${f.name}${f.is_active ? ' · active' : ''}` }));

  let body;
  if (loading) body = <Card><p className="table-muted">Loading…</p></Card>;
  else if (!data || !flow) {
    body = <EmptyState icon={Sparkles} title="No flow selected" description="Pick a flow above to see analytics." />;
  } else {
    body = (
      <>
        <div className="stat-strip">
          <KPI label="Triggered"      n={data.totals.triggered} />
          <KPI label="Completed"      n={data.totals.completed} tone="success" />
          <KPI label="Abandoned"      n={data.totals.abandoned} />
          <KPI label="Handed off"     n={data.totals.handed_off} />
          <KPI label="Leads captured" n={data.totals.leads_captured} />
          <KPI label="Completion rate" n={`${data.completion_rate}%`} tone={data.completion_rate >= 50 ? 'success' : 'warning'} />
          <KPI label="Lead-capture rate" n={`${data.lead_capture_rate}%`} tone={data.lead_capture_rate >= 30 ? 'success' : 'warning'} />
        </div>

        {data.by_channel && (
          <Section title="By channel" subtitle="The same flow on each messaging app, for the selected period">
            <ChannelBreakdown byChannel={data.by_channel} />
          </Section>
        )}

        <Section title="Success funnel" subtitle="How many completed conversations passed through each node">
          {funnelRows.length === 0 ? (
            <p className="table-muted">No completed conversations yet.</p>
          ) : (
            <div style={{ height: Math.max(220, funnelRows.length * 32) }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={funnelRows} layout="vertical" margin={{ top: 4, right: 30, left: 12, bottom: 4 }}>
                  <XAxis type="number" hide />
                  <YAxis dataKey="label" type="category" width={140}
                         tick={{ fill: 'var(--text-secondary)', fontSize: 12 }} />
                  <Tooltip
                    cursor={{ fill: 'var(--surface-sunken)' }}
                    contentStyle={{
                      background: 'var(--surface-elevated)',
                      border: '1px solid var(--border-default)',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="count" radius={[0, 4, 4, 0]}>
                    {funnelRows.map((row, i) => (
                      <Cell key={i} fill={row.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Section>

        <Section title="Node funnel"
                 subtitle="For each step: conversations that reached it, went on, are waiting there now, or stopped there (abandoned, failed or ended early)">
          <NodeFunnel rows={data.node_funnel || []} />
        </Section>

        <Section title="Ad funnel"
                 subtitle="Click-to-WhatsApp campaigns linked to this flow: ad click → conversation → lead → converted"
                 action={<Badge size="sm" variant="info">WhatsApp only</Badge>}>
          {channel === 'telegram'
            ? <Alert variant="info">Click-to-WhatsApp ads only start WhatsApp chats, so there is no ad funnel for Telegram.</Alert>
            : <AdFunnel funnel={data.ctwa_funnel} />}
        </Section>

        <div>
          <Button as={Link} to={`/admin/bot-flows/${id}/edit`} icon={ChevronRight}>Open in editor</Button>
        </div>
      </>
    );
  }

  return (
    <PageContainer width="lg">
      <PageHeader
        title="Flow analytics"
        subtitle="How people move through your flow — and where they drop off."
        backHref="/admin/bot-flows"
      />
      <div style={{ display: 'grid', gap: 16 }}>
        <Card padding="sm">
          <div className="filter-row">
            <div className="filter-row__grow">
              <Select aria-label="Flow" options={flowOptions} value={id ? String(id) : ''} placeholder="Pick a flow"
                onChange={(v) => navigate(`/admin/bot-flows/${v}/analytics`)} />
            </div>
            <Select aria-label="Channel" options={CHANNEL_FILTER_OPTIONS} value={channel} onChange={setChannel}
              fullWidth={false} className="filter-row__select" />
            <Select aria-label="Period for the funnels" options={PERIOD_OPTIONS} value={days} onChange={setDays}
              fullWidth={false} className="filter-row__select" />
          </div>
        </Card>
        {body}
      </div>
    </PageContainer>
  );
}

const CHANNEL_METRICS = [
  ['started', 'Started'],
  ['completed', 'Completed'],
  ['handed_off', 'Handed off'],
  ['leads_captured', 'Leads'],
];

export function ChannelBreakdown({ byChannel }) {
  return (
    <div className="data-grid-wrap">
      <table className="data-grid">
        <thead>
          <tr>
            <th>Channel</th>
            {CHANNEL_METRICS.map(([k, label]) => <th key={k} className="data-grid__num">{label}</th>)}
          </tr>
        </thead>
        <tbody>
          {['whatsapp', 'telegram'].map((c) => (
            <tr key={c}>
              <td><ChannelBadge channel={c} /></td>
              {CHANNEL_METRICS.map(([k]) => (
                <td key={k} className="data-grid__num">{num(byChannel?.[c]?.[k])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const num = (v) => (v ?? 0).toLocaleString();
const money = (v) => (v == null ? '—' : `₹${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`);
const pct = (v) => (v == null ? '—' : `${v}%`);

export function NodeFunnel({ rows }) {
  const reached = rows.filter((r) => r.entered > 0 || r.in_current_version);
  const max = Math.max(1, ...reached.map((r) => r.entered));
  if (!reached.some((r) => r.entered > 0)) {
    return <Empty subtle>No conversations in this period yet.</Empty>;
  }
  return (
    <div className="data-grid-wrap">
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 640 }}>
        <thead>
          <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
            <th style={th}>Step</th>
            <th style={{ ...th, textAlign: 'right' }}>Entered</th>
            <th style={{ ...th, textAlign: 'right' }}>Went on</th>
            <th style={{ ...th, textAlign: 'right' }}>Waiting</th>
            <th style={{ ...th, textAlign: 'right' }}>Dropped off</th>
          </tr>
        </thead>
        <tbody>
          {reached.map((r) => {
            const meta = getNodeMeta(r.node_type || 'unknown');
            return (
              <tr key={r.node_id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                <td style={{ ...td, maxWidth: 380 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: meta.color, flexShrink: 0 }} />
                    <strong style={{ color: 'var(--text-primary)' }}>
                      {r.in_current_version ? (meta.label || r.label) : 'Removed step'}
                    </strong>
                    {!r.in_current_version && <span style={pill}>older version</span>}
                  </div>
                  {r.summary && (
                    <div style={{
                      marginTop: 2, marginLeft: 18, fontSize: 12, color: 'var(--text-tertiary)',
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }}>{r.summary}</div>
                  )}
                  <div style={{ marginTop: 5, marginLeft: 18, height: 4, background: 'var(--surface-sunken)', borderRadius: 2 }}>
                    <div style={{ width: `${(r.entered / max) * 100}%`, height: '100%', background: meta.color, borderRadius: 2 }} />
                  </div>
                </td>
                <td style={tdNum}>{num(r.entered)}</td>
                <td style={tdNum}>{num(r.exited)}</td>
                <td style={{ ...tdNum, color: 'var(--text-secondary)' }}>{num(r.waiting)}</td>
                <td style={{ ...tdNum, color: r.dropped_off ? 'var(--danger)' : 'var(--text-tertiary)', fontWeight: r.dropped_off ? 700 : 400 }}>
                  {num(r.dropped_off)}{r.dropped_off ? ` · ${r.drop_off_rate}%` : ''}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function AdFunnel({ funnel }) {
  const campaigns = funnel?.campaigns || [];
  if (campaigns.length === 0) {
    return <Empty subtle>No Click-to-WhatsApp campaign is linked to this flow.</Empty>;
  }
  const t = funnel.totals;
  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginBottom: 12 }}>
        <KPI label="Ad clicks"      n={num(t.clicks)}        color="var(--brand-primary)" />
        <KPI label="Conversations"  n={num(t.conversations)} color="var(--info)" />
        <KPI label="Leads"          n={num(t.leads)}         color="var(--brand-primary-hover)" />
        <KPI label="Converted"      n={num(t.converted)}     color="var(--success)" />
        <KPI label="Spend"          n={money(t.spent)}       color="var(--text-primary)" />
        <KPI label="Cost per lead"  n={money(t.cost_per_lead)} color="var(--warning)" />
      </div>
      <div className="data-grid-wrap">
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 720 }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
              <th style={th}>Campaign</th>
              <th style={{ ...th, textAlign: 'right' }}>Clicks</th>
              <th style={{ ...th, textAlign: 'right' }}>Conversations</th>
              <th style={{ ...th, textAlign: 'right' }}>Leads</th>
              <th style={{ ...th, textAlign: 'right' }}>Converted</th>
              <th style={{ ...th, textAlign: 'right' }}>Spend</th>
              <th style={{ ...th, textAlign: 'right' }}>Cost / lead</th>
              <th style={{ ...th, textAlign: 'right' }}>Cost / conversion</th>
            </tr>
          </thead>
          <tbody>
            {campaigns.map((c) => (
              <tr key={c.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                <td style={td}>
                  <Link to={`/admin/ctwa/${c.id}`} style={{ color: 'var(--text-primary)', fontWeight: 600, textDecoration: 'none' }}>
                    {c.name}
                  </Link>
                  {!c.is_active && <span style={{ ...pill, marginLeft: 6 }}>paused</span>}
                </td>
                <td style={tdNum}>{num(c.clicks)}</td>
                <td style={tdNum}>{num(c.conversations)}<Sub>{pct(c.click_to_conversation_rate)}</Sub></td>
                <td style={tdNum}>{num(c.leads)}<Sub>{pct(c.conversation_to_lead_rate)}</Sub></td>
                <td style={tdNum}>{num(c.converted)}<Sub>{pct(c.lead_to_converted_rate)}</Sub></td>
                <td style={tdNum}>{money(c.spent)}</td>
                <td style={{ ...tdNum, fontWeight: 700 }}>{money(c.cost_per_lead)}</td>
                <td style={tdNum}>{money(c.cost_per_conversion)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--text-tertiary)' }}>
        Percentages are the share of the previous step. Clicks and spend are campaign totals synced from Meta
        (not limited to the selected period); conversations and leads are counted here.
      </p>
    </>
  );
}

function Sub({ children }) {
  return <span style={{ display: 'block', fontSize: 11, color: 'var(--text-tertiary)', fontWeight: 400 }}>{children}</span>;
}

function KPI({ label, n, tone }) {
  return (
    <Card padding="sm">
      <div className={`mini-stat__value${tone ? ` mini-stat__value--${tone}` : ''}`}>{n}</div>
      <div className="mini-stat__label">{label}</div>
    </Card>
  );
}

function Empty({ children }) {
  return <p className="table-muted analytics-empty">{children}</p>;
}

function Section({ title, subtitle, action, children }) {
  return (
    <Card>
      <Card.Header title={title} subtitle={subtitle} action={action} />
      {children}
    </Card>
  );
}

const th = { padding: '10px 12px', textAlign: 'left', fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--text-tertiary)' };
const td = { padding: '10px 12px', verticalAlign: 'middle' };
const tdNum = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--text-primary)' };
const pill = { padding: '2px 8px', fontSize: 10, fontWeight: 600, color: 'var(--text-tertiary)', background: 'var(--surface-sunken)', border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-pill)', letterSpacing: '0.04em', textTransform: 'uppercase', fontFamily: 'var(--font-mono)' };
