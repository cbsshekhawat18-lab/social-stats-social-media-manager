/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * LeadDetailPage — full lead view with tabs.
 *
 * Tabs: Overview / Activity / Conversation / Custom fields.
 * Header: name, source channel (WhatsApp / Telegram), contact details,
 * status select, quality score; quick actions "Score with AI" / "Convert".
 */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Star, Sparkles, CheckCircle2, User, Bot, Clock, Phone, Mail, MapPin,
} from 'lucide-react';

import PageContainer from '../../components/layout/PageContainer';
import PageHeader from '../../components/layout/PageHeader';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ChannelBadge, { normalizeChannel } from '../../components/ui/ChannelBadge';
import EmptyState from '../../components/ui/EmptyState';
import Input from '../../components/ui/Input';
import Modal from '../../components/ui/Modal';
import Select from '../../components/ui/Select';
import Tabs from '../../components/ui/Tabs';
import Textarea from '../../components/ui/Textarea';
import ToolCallCard from '../messaging/ToolCallCard';
import { leadName } from './LeadsPage';
import { leadAPI } from '../../services/api';
import toast from '../../components/ui/toast';

const STATUS_OPTIONS = [
  { value: 'new',       label: 'New' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'qualified', label: 'Qualified' },
  { value: 'converted', label: 'Converted' },
  { value: 'lost',      label: 'Lost' },
  { value: 'spam',      label: 'Spam' },
];

export default function LeadDetailPage() {
  const { id } = useParams();
  const [lead,    setLead]    = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab,     setTab]     = useState('overview');
  const [scoring, setScoring] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);

  function load() {
    setLoading(true);
    leadAPI.get(id)
      .then((r) => setLead(r.data))
      .catch(() => toast.error('Could not load lead'))
      .finally(() => setLoading(false));
  }
  useEffect(load, [id]);

  async function changeStatus(status) {
    try {
      const r = await leadAPI.status(id, { status });
      setLead(r.data);
      toast.success(`Status: ${status}`);
    } catch { toast.error('Could not update'); }
  }

  async function scoreWithAI() {
    setScoring(true);
    try {
      await leadAPI.scoreWithAI(id);
      toast.success('AI scored this lead');
      load();
    } catch (e) { toast.error(e?.response?.data?.error || 'Scoring failed'); } finally { setScoring(false); }
  }

  async function addNote(content) {
    if (!content.trim()) return;
    try {
      await leadAPI.activity(id, { activity_type: 'note', content });
      toast.success('Note added');
      load();
    } catch { toast.error('Could not add note'); }
  }

  if (!lead) {
    return (
      <PageContainer width="lg">
        <PageHeader title="Lead" backHref="/admin/leads" />
        <Card><p className="table-muted">{loading ? 'Loading…' : 'This lead could not be loaded.'}</p></Card>
      </PageContainer>
    );
  }

  const customFieldKeys = Object.keys(lead.custom_fields || {});
  const channel = normalizeChannel(lead.source_channel) || 'whatsapp';
  const tabs = [
    { value: 'overview', label: 'Overview' },
    { value: 'activity', label: `Activity (${lead.activities?.length || 0})` },
    { value: 'conversation', label: 'Conversation' },
    { value: 'custom', label: `Custom fields (${customFieldKeys.length})` },
  ];
  const meta = [
    <ChannelBadge key="ch" channel={channel} size="sm" />,
    lead.phone && <span key="p"><Phone size={12} aria-hidden="true" /> {lead.phone}</span>,
    lead.email && <span key="e"><Mail size={12} aria-hidden="true" /> {lead.email}</span>,
    lead.location && <span key="l"><MapPin size={12} aria-hidden="true" /> {lead.location}</span>,
  ].filter(Boolean);

  return (
    <PageContainer width="lg">
      <PageHeader
        title={leadName(lead)}
        backHref="/admin/leads"
        meta={meta}
        actions={(
          <>
            <Select aria-label="Lead status" options={STATUS_OPTIONS} value={lead.status}
              onChange={changeStatus} fullWidth={false} size="sm" className="header-select" />
            <Button variant="secondary" size="sm" icon={Sparkles} loading={scoring} onClick={scoreWithAI}>
              {scoring ? 'Scoring…' : 'Score with AI'}
            </Button>
            <Button size="sm" icon={CheckCircle2} onClick={() => setConvertOpen(true)} disabled={lead.status === 'converted'}>
              Convert
            </Button>
          </>
        )}
      />

      <div style={{ display: 'grid', gap: 16 }}>
        {lead.quality_score != null && (
          <Card padding="sm">
            <div className="table-badges">
              <Badge variant={scoreVariant(lead.quality_score)}>
                <Star size={11} fill="currentColor" aria-hidden="true" /> {lead.quality_score}/100
              </Badge>
              {lead.quality_reason && <span className="table-muted">{lead.quality_reason}</span>}
            </div>
          </Card>
        )}

        <Tabs tabs={tabs} value={tab} onChange={setTab} variant="underline" ariaLabel="Lead sections" />

        <div role="tabpanel" aria-label={tabs.find((t) => t.value === tab)?.label}>
          {tab === 'overview'     && <Overview lead={lead} />}
          {tab === 'activity'     && <Activity lead={lead} onAddNote={addNote} />}
          {tab === 'conversation' && <ConversationTab lead={lead} channel={channel} />}
          {tab === 'custom'       && <CustomTab lead={lead} />}
        </div>
      </div>

      <ConvertModal open={convertOpen} lead={lead} onClose={() => setConvertOpen(false)}
        onConverted={() => { setConvertOpen(false); load(); }} />
    </PageContainer>
  );
}

function scoreVariant(score) {
  if (score >= 80) return 'success';
  if (score >= 60) return 'warning';
  return 'default';
}

// ─────────────────────────────────────────────────────────
// Tab: Overview
// ─────────────────────────────────────────────────────────
function Overview({ lead }) {
  const rows = [
    ['Interest', lead.interest],
    ['Budget',   lead.budget],
    ['Location', lead.location],
    ['Tags',     (lead.tags || []).join(', ')],
    [],
    ['Channel',         lead.source_channel && <ChannelBadge channel={lead.source_channel} size="sm" />],
    ['Captured by',     (lead.tags || []).includes('ai_agent') ? 'AI agent' : null],
    ['Source flow',     lead.source_flow_name],
    ['Source ad',       lead.source_ad_name || lead.source_ad_id],
    ['Source campaign', lead.source_campaign_name || lead.source_campaign_id],
    [],
    ['Created',  lead.created_at && new Date(lead.created_at).toLocaleString()],
    ['Updated',  lead.updated_at && new Date(lead.updated_at).toLocaleString()],
    ['Converted at', lead.converted_at && new Date(lead.converted_at).toLocaleString()],
    ['Conversion value', lead.conversion_value && `₹${Number(lead.conversion_value).toLocaleString()}`],
  ];
  return (
    <Card>
      <dl className="detail-rows">
        {rows.map((r, i) => (r.length === 0
          ? <div key={i} className="detail-rows__gap" />
          : <Row key={i} k={r[0]} v={r[1]} />))}
      </dl>
    </Card>
  );
}

function Row({ k, v }) {
  if (!v) return null;
  return (
    <div className="detail-rows__row">
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// Tab: Activity (timeline + add note)
// ─────────────────────────────────────────────────────────
function Activity({ lead, onAddNote }) {
  const [draft, setDraft] = useState('');
  const acts = lead.activities || [];
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Card padding="sm">
        <Textarea label="Add a note" hint="Visible to your team." value={draft} minRows={2}
          onChange={(e) => setDraft(e.target.value)} />
        <div className="form-actions">
          <Button size="sm" disabled={!draft.trim()} onClick={() => { onAddNote(draft); setDraft(''); }}>Add note</Button>
        </div>
      </Card>

      {acts.length === 0 ? (
        <EmptyState compact icon={Clock} title="No activity yet" />
      ) : (
        <ul className="activity-list">
          {acts.map((a) => (
            <li key={a.id}>
              <Card padding="sm">
                <div className="table-badges">
                  <Badge size="sm">{a.activity_type}</Badge>
                  {a.actor_email && <span className="table-muted">{a.actor_email}</span>}
                  <span className="table-muted activity-list__time">
                    <Clock size={10} aria-hidden="true" /> {new Date(a.created_at).toLocaleString()}
                  </span>
                </div>
                {a.content && <div className="activity-list__body">{a.content}</div>}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// Tab: Conversation (calls /timeline/ for bot_steps)
// ─────────────────────────────────────────────────────────
function ConversationTab({ lead, channel }) {
  const [steps, setSteps] = useState(null);
  useEffect(() => {
    leadAPI.timeline(lead.id)
      .then((r) => setSteps(r.data?.bot_steps || []))
      .catch(() => setSteps([]));
  }, [lead.id]);

  if (steps === null) return <Card><p className="table-muted">Loading conversation…</p></Card>;
  if (steps.length === 0) {
    return <EmptyState compact icon={Bot} title="No bot conversation linked to this lead" />;
  }
  // The timeline returns newest-first; render oldest-first for chat readability
  const ordered = [...steps].reverse();
  return (
    <Card>
      <ol className="conv-timeline">
        {ordered.map((s) => {
          const isUser = s.direction === 'user_to_bot';
          const text = (s.payload?.text || s.payload?.body || s.payload?.caption || '').toString();
          if (s.direction === 'system') {
            return (
              <li key={s.id} className="conv-step conv-step--system">
                {s.node_type === 'ai_tool' && s.payload?.tool
                  ? <ToolCallCard call={s.payload} />
                  : <Badge size="sm">{s.node_type}</Badge>}
              </li>
            );
          }
          return (
            <li key={s.id} className={`conv-step ${isUser ? 'conv-step--user' : 'conv-step--bot'}`}>
              <span className="conv-step__avatar" aria-hidden="true">{isUser ? <User size={12} /> : <Bot size={12} />}</span>
              <div className={`conv-bubble conv-bubble--${isUser ? 'user' : channel}`}>
                {text || <em className="table-muted">({s.node_type})</em>}
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────
// Tab: Custom Fields
// ─────────────────────────────────────────────────────────
function CustomTab({ lead }) {
  const entries = Object.entries(lead.custom_fields || {});
  if (entries.length === 0) return <EmptyState compact icon={Sparkles} title="No custom fields collected" />;
  return (
    <Card>
      <dl className="detail-rows">
        {entries.map(([k, v]) => (
          <Row key={k} k={k} v={typeof v === 'object' ? JSON.stringify(v) : String(v)} />
        ))}
      </dl>
    </Card>
  );
}

function ConvertModal({ open, lead, onClose, onConverted }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      await leadAPI.convert(lead.id, Number(value || 0));
      toast.success(`Converted (₹${Number(value || 0).toLocaleString()})`);
      onConverted();
    } catch (e) { toast.error(e?.response?.data?.error || 'Could not convert'); } finally { setBusy(false); }
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Convert lead"
      description={`Mark ${leadName(lead)} as converted. Optional: enter the deal value.`}
      size="sm"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button icon={CheckCircle2} loading={busy} onClick={go}>Convert</Button>
        </>
      )}
    >
      <Input type="number" label="Conversion value (₹)" value={value} placeholder="50000" autoFocus
        onChange={(e) => setValue(e.target.value)} />
    </Modal>
  );
}
