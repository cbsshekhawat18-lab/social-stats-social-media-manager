/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * BotFlowsListPage — entry point for the bot builder.
 *
 * Filter tabs (All / Active / Draft), grid of flow cards (trigger, "Runs on"
 * channels, stats), "+ Create flow" opens a modal asking for a name + trigger
 * (or an AI prompt) and routes into the editor.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bot, Plus, Sparkles, Copy, Trash2, BarChart3, Pencil, Wand2,
} from 'lucide-react';

import PageContainer from '../../components/layout/PageContainer';
import PageHeader from '../../components/layout/PageHeader';
import Alert from '../../components/ui/Alert';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import EmptyState from '../../components/ui/EmptyState';
import Input from '../../components/ui/Input';
import Modal from '../../components/ui/Modal';
import SegmentedTabs from '../../components/ui/SegmentedTabs';
import Select from '../../components/ui/Select';
import Textarea from '../../components/ui/Textarea';
import RunsOn from '../../components/bot/RunsOn';
import { botAPI, botTemplateAPI } from '../../services/api';
import toast from '../../components/ui/toast';

export const TRIGGER_OPTIONS = [
  { value: 'ctwa_ad',       label: 'Click-to-WhatsApp ad (WhatsApp only)' },
  { value: 'keyword',       label: 'Keyword in message' },
  { value: 'first_message', label: 'First message ever' },
  { value: 'referral_link', label: 'Link referral (wa.me or t.me deep link)' },
  { value: 'manual',        label: 'Manually triggered' },
];
const TRIGGER_SHORT = {
  ctwa_ad: 'Click-to-WhatsApp ad', keyword: 'Keyword', first_message: 'First message',
  button_reply: 'Button reply', referral_link: 'Link referral', manual: 'Manual',
};

const FILTERS = [
  { id: 'all',    label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'draft',  label: 'Draft' },
];

export default function BotFlowsListPage() {
  const navigate = useNavigate();
  const [flows,    setFlows]    = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [filter,   setFilter]   = useState('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [templates, setTemplates] = useState([]);

  function load() {
    setLoading(true);
    botAPI.list({ /* server filters can be added later */ })
      .then((r) => setFlows(r.data?.results || r.data || []))
      .catch(() => toast.error('Could not load flows'))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);

  // Featured templates for the empty-state
  useEffect(() => {
    botTemplateAPI.list({ featured: '1' })
      .then((r) => setTemplates(r.data?.results || r.data || []))
      .catch(() => setTemplates([]));
  }, []);

  const visible = useMemo(() => {
    if (filter === 'active') return flows.filter((f) => f.is_active);
    if (filter === 'draft')  return flows.filter((f) => !f.is_active);
    return flows;
  }, [flows, filter]);

  async function duplicate(id) {
    try {
      const r = await botAPI.duplicate(id);
      toast.success('Duplicated');
      navigate(`/admin/bot-flows/${r.data.id}/edit`);
    } catch { toast.error('Could not duplicate'); }
  }
  async function destroy(id) {
    if (!window.confirm('Delete this flow? This cannot be undone.')) return;
    try {
      await botAPI.delete(id);
      setFlows((fs) => fs.filter((f) => f.id !== id));
      toast.success('Deleted');
    } catch { toast.error('Could not delete'); }
  }

  let body;
  if (loading) body = <Card><p className="table-muted">Loading…</p></Card>;
  else if (visible.length === 0) body = <Empty templates={templates} onCreate={() => setCreateOpen(true)} />;
  else {
    body = (
      <div className="flow-grid">
        {visible.map((f) => (
          <FlowCard key={f.id} flow={f} onDuplicate={() => duplicate(f.id)} onDelete={() => destroy(f.id)} />
        ))}
      </div>
    );
  }

  return (
    <PageContainer width="lg">
      <PageHeader
        title="Bot flows"
        subtitle="Build chatbots that capture and qualify leads on WhatsApp and Telegram."
        actions={(
          <>
            <Button as={Link} to="/admin/bot-templates" variant="secondary" icon={Sparkles}>Browse templates</Button>
            <Button icon={Plus} onClick={() => setCreateOpen(true)}>Create flow</Button>
          </>
        )}
      />

      <div style={{ display: 'grid', gap: 16 }}>
        <div>
          <SegmentedTabs
            compact
            active={filter}
            onChange={setFilter}
            items={FILTERS.map((f) => ({ ...f, label: f.id === 'all' ? `All · ${flows.length}` : f.label }))}
          />
        </div>
        {body}
      </div>

      <CreateModal open={createOpen} onClose={() => setCreateOpen(false)}
        onCreated={(id) => navigate(`/admin/bot-flows/${id}/edit`)} />
    </PageContainer>
  );
}

function FlowCard({ flow, onDuplicate, onDelete }) {
  return (
    <Card padding="md" className="flow-card">
      <div className="flow-card__head">
        <Link to={`/admin/bot-flows/${flow.id}/edit`} className="flow-card__name">{flow.name}</Link>
        <Badge size="sm" variant={flow.is_active ? 'success' : 'default'}>{flow.is_active ? 'Active' : 'Draft'}</Badge>
      </div>

      <div className="table-badges">
        <Badge size="sm">{TRIGGER_SHORT[flow.trigger_type] || flow.trigger_type.replace(/_/g, ' ')}</Badge>
      </div>
      <RunsOn flow={flow} />

      <div className="flow-card__stats">
        <Stat n={flow.total_triggered}      label="triggered" />
        <Stat n={flow.total_leads_captured} label="leads" />
        <Stat n={`${flow.completion_rate || 0}%`} label="complete" />
      </div>

      <div className="flow-card__foot">
        <span className="table-muted">
          Updated {flow.updated_at ? new Date(flow.updated_at).toLocaleDateString() : '—'}
        </span>
        <span className="table-badges">
          <Button as={Link} to={`/admin/bot-flows/${flow.id}/edit`} variant="ghost" size="sm" icon={Pencil}
            aria-label={`Edit ${flow.name}`} />
          <Button as={Link} to={`/admin/bot-flows/${flow.id}/analytics`} variant="ghost" size="sm" icon={BarChart3}
            aria-label={`Analytics for ${flow.name}`} />
          <Button variant="ghost" size="sm" icon={Copy} onClick={onDuplicate} aria-label={`Duplicate ${flow.name}`} />
          <Button variant="ghost" size="sm" icon={Trash2} onClick={onDelete} aria-label={`Delete ${flow.name}`} />
        </span>
      </div>
    </Card>
  );
}

function Stat({ n, label }) {
  return (
    <div className="flow-card__stat">
      <div className="mini-stat__value">{n}</div>
      <div className="mini-stat__label">{label}</div>
    </div>
  );
}

function Empty({ templates, onCreate }) {
  return (
    <EmptyState
      icon={Bot}
      title="Create your first bot flow"
      description="Build it from scratch, start from a template, or let AI draft it. Flows answer on WhatsApp and Telegram."
      action={(
        <div style={{ display: 'grid', gap: 16, justifyItems: 'center' }}>
          <Button icon={Plus} onClick={onCreate}>Create flow</Button>
          {templates.length > 0 && (
            <div className="table-badges">
              <span className="table-muted">Featured templates:</span>
              {templates.slice(0, 3).map((t) => (
                <Button key={t.id} as={Link} to={`/admin/bot-templates/${t.id}`} variant="secondary" size="sm">{t.name}</Button>
              ))}
            </div>
          )}
        </div>
      )}
    />
  );
}

const INDUSTRY_OPTIONS = [
  { value: '', label: 'Any' },
  { value: 'real-estate', label: 'Real estate' },
  { value: 'healthcare', label: 'Healthcare' },
  { value: 'restaurant', label: 'Restaurant' },
  { value: 'fitness', label: 'Fitness / gym' },
  { value: 'ecommerce', label: 'E-commerce' },
  { value: 'education', label: 'Education' },
  { value: 'services', label: 'Services' },
];

function CreateModal({ open, onClose, onCreated }) {
  const [mode, setMode] = useState('blank'); // 'blank' | 'ai'

  // Blank-flow state
  const [name, setName] = useState('');
  const [triggerType, setTriggerType] = useState('ctwa_ad');

  // AI flow state
  const [prompt, setPrompt] = useState('');
  const [industry, setIndustry] = useState('');
  const [aiName, setAiName] = useState('');
  const [aiWarning, setAiWarning] = useState(null);

  const [busy, setBusy] = useState(false);

  async function goBlank() {
    if (!name.trim()) { toast.error('Pick a name'); return; }
    setBusy(true);
    try {
      const r = await botAPI.create({
        name: name.trim(), description: '',
        trigger_type: triggerType, trigger_config: {},
        nodes: [{ id: 'start', type: 'start', position: { x: 100, y: 200 }, data: {} }],
        edges: [], starting_node_id: 'start',
      });
      onCreated(r.data.id);
    } catch {
      toast.error('Could not create flow');
      setBusy(false);
    }
  }

  async function goAI() {
    if (!prompt.trim()) { toast.error('Describe the flow you want'); return; }
    setBusy(true);
    setAiWarning(null);
    try {
      const r = await botAPI.generateWithAI({
        prompt: prompt.trim(),
        industry: industry || undefined,
        name: aiName.trim() || undefined,
      });
      const v = r.data?.validation;
      if (v && Array.isArray(v.errors) && v.errors.length > 0) {
        // Persist anyway — the user can fix in the editor — but warn first.
        setAiWarning(`AI made ${v.errors.length} mistake${v.errors.length === 1 ? '' : 's'}. Opening anyway — review the highlighted nodes.`);
        setTimeout(() => onCreated(r.data.flow_id), 1100);
      } else {
        toast.success(`Generated ${r.data.node_count} nodes`);
        onCreated(r.data.flow_id);
      }
    } catch (e) {
      toast.error(e?.response?.data?.error || 'AI generation failed');
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create a flow"
      size="sm"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          {mode === 'blank'
            ? <Button loading={busy} onClick={goBlank}>Create + open editor</Button>
            : <Button icon={Wand2} loading={busy} onClick={goAI}>{busy ? 'Generating…' : 'Generate'}</Button>}
        </>
      )}
    >
      <div style={{ display: 'grid', gap: 12 }}>
        <SegmentedTabs
          compact
          active={mode}
          onChange={setMode}
          items={[
            { id: 'blank', label: 'From scratch' },
            { id: 'ai', label: <><Wand2 size={12} aria-hidden="true" /> Generate with AI</> },
          ]}
        />

        {mode === 'blank' ? (
          <>
            <Input label="Name" value={name} autoFocus placeholder="Real-estate lead capture"
              onChange={(e) => setName(e.target.value)} />
            <Select label="Trigger" options={TRIGGER_OPTIONS} value={triggerType} onChange={setTriggerType} />
            <p className="table-muted">
              You can change the trigger any time. Every trigger except Click-to-WhatsApp ads also works on Telegram.
            </p>
          </>
        ) : (
          <>
            <Textarea
              label="Describe what your bot should do"
              value={prompt} autoFocus minRows={4}
              placeholder="E.g. Greet leads from our gym ad, ask which goal (weight loss / strength / cardio), capture name and phone, then offer to book a free trial slot."
              onChange={(e) => setPrompt(e.target.value)}
            />
            <div className="ai-agent-grid">
              <Select label="Industry (optional)" options={INDUSTRY_OPTIONS} value={industry} onChange={setIndustry} />
              <Input label="Name (optional)" value={aiName} placeholder="Auto-named if empty"
                onChange={(e) => setAiName(e.target.value)} />
            </div>
            <Alert variant="info">Social Stats drafts the flow. You can edit every step in the visual editor.</Alert>
            {aiWarning && <Alert variant="warning">{aiWarning}</Alert>}
          </>
        )}
      </div>
    </Modal>
  );
}
