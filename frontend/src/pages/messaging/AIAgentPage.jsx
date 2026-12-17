/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * AIAgentPage — the workspace's always-on AI agent (Messaging → Conversational AI).
 *
 * Tabs:
 *   Setup        on/off, persona, tone, channels, tools, limits
 *   Knowledge    what the agent answers from + semantic search status
 *   Test chat    a sandbox: the agent runs with its tools in dry-run mode
 *   Performance  conversations, handoffs, leads, tool calls and cost per channel
 *
 * Flows always come first: the agent only answers messages no flow handles.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  BarChart3, BookOpen, Bot, Building2, MessageSquare, Plus, RotateCcw, Save, Send, Settings2, Trash2,
} from 'lucide-react';

import PageContainer from '../../components/layout/PageContainer';
import PageHeader from '../../components/layout/PageHeader';
import SplitLayout from '../../components/layout/SplitLayout';
import Alert from '../../components/ui/Alert';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ChannelBadge, { channelLabel } from '../../components/ui/ChannelBadge';
import Input from '../../components/ui/Input';
import Select from '../../components/ui/Select';
import Switch from '../../components/ui/Switch';
import Tabs from '../../components/ui/Tabs';
import Textarea from '../../components/ui/Textarea';
import EmptyState from '../../components/ui/EmptyState';
import { aiAgentAPI } from '../../services/api';
import { useCurrentClientId } from '../../stores/appStore';
import ToolCallCard from './ToolCallCard';

export { ToolCallCard };

export function describeError(e) {
  const data = e?.response?.data;
  if (!data) return e?.message || 'Something went wrong.';
  if (typeof data === 'string') return data;
  if (data.detail) return String(data.detail);
  const lines = Object.entries(data).map(([field, m]) => {
    const text = Array.isArray(m) ? m.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') : String(m);
    return field === 'non_field_errors' ? text : `${field.replace(/_/g, ' ')}: ${text}`;
  });
  return lines.join('\n') || 'Something went wrong.';
}

export const TOOL_INFO = {
  capture_lead: {
    label: 'Save leads',
    description: 'When a customer shows real interest, save them as a lead (name, email, what they want) so your team can follow up.',
  },
  update_contact: {
    label: 'Update the contact',
    description: "Correct the customer's saved name or email, or add tags such as \"wholesale\". Only ever the person chatting.",
  },
  handoff_to_human: {
    label: 'Hand off to a person',
    description: 'Pass the chat to your team when the customer asks for a person or needs something the agent can\'t do. The thread is marked unread in the inbox.',
  },
  search_knowledge: {
    label: 'Search the knowledge base',
    description: 'Look up answers in your knowledge base (prices, policies, opening hours). The agent may search more than once.',
  },
  lookup: {
    label: 'Live lookups (advanced)',
    description: 'Read-only HTTPS GET requests to your own systems, e.g. order status. The answer is treated as data, never as instructions. Max 5 seconds, first 2 KB.',
  },
};

const TONES = [
  { value: 'friendly', label: 'Friendly' },
  { value: 'professional', label: 'Professional' },
  { value: 'casual', label: 'Casual' },
  { value: 'concise', label: 'Short and to the point' },
];
const TIERS = [
  { value: 'fast', label: 'Fast — cheaper, quick answers' },
  { value: 'smart', label: 'Smart — better answers, costs more' },
];
const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const ALL_CHANNELS = ['whatsapp', 'telegram'];
const TABS = [
  { value: 'setup', label: 'Setup', icon: Settings2 },
  { value: 'knowledge', label: 'Knowledge', icon: BookOpen },
  { value: 'test', label: 'Test chat', icon: MessageSquare },
  { value: 'performance', label: 'Performance', icon: BarChart3 },
];

const toList = (text) => String(text || '').split(',').map((s) => s.trim()).filter(Boolean);

export default function AIAgentPage() {
  // Admins and staff work on the client picked in the sidebar switcher.
  const isAdminArea = useLocation().pathname.startsWith('/admin');
  const selectedClientId = useCurrentClientId();
  const ws = useMemo(
    () => (isAdminArea && selectedClientId ? { client_id: selectedClientId } : undefined),
    [isAdminArea, selectedClientId],
  );
  const needsClient = isAdminArea && !selectedClientId;
  const [tab, setTab] = useState('setup');
  const [data, setData] = useState(null);        // {config, saved, ai_configured, knowledge, tools}
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotice(null);
    setData(null);
    setDraft(null);
    try {
      const res = await aiAgentAPI.getConfig(ws);
      setData(res.data);
      setDraft(res.data.config);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, [ws]);

  useEffect(() => {
    if (needsClient) { setLoading(false); return; }
    load();
  }, [load, needsClient]);

  const dirty = useMemo(
    () => !!(data && draft && JSON.stringify(data.config) !== JSON.stringify(draft)),
    [data, draft],
  );

  const set = (patch) => { setDraft((d) => ({ ...d, ...patch })); setNotice(null); };

  async function save(patch) {
    const body = { ...draft, ...(patch || {}) };
    delete body.created_at;
    delete body.updated_at;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await aiAgentAPI.saveConfig(body, ws);
      setData(res.data);
      setDraft(res.data.config);
      setNotice(patch && 'is_enabled' in patch
        ? (patch.is_enabled ? 'The AI agent is on.' : 'The AI agent is off.')
        : 'Saved.');
    } catch (e) {
      setError(describeError(e));
    } finally {
      setSaving(false);
    }
  }

  const enabled = !!data?.config?.is_enabled;

  return (
    <PageContainer>
      <PageHeader
        title="AI Agent"
        subtitle="An always-on assistant that answers WhatsApp and Telegram messages no flow handles"
        actions={tab === 'setup' && draft ? (
          <Button icon={Save} onClick={() => save()} loading={saving} disabled={!dirty || saving}>
            Save changes
          </Button>
        ) : null}
      />

      {needsClient && (
        <Card>
          <EmptyState
            icon={Building2}
            title="Pick a client"
            description="Each client workspace has its own AI agent. Choose a client in the switcher at the bottom of the sidebar to set it up."
          />
        </Card>
      )}
      {loading && <Card><Card.Body>Loading…</Card.Body></Card>}
      {!loading && !draft && error && <Alert variant="danger">{error}</Alert>}

      {draft && (
        <div style={{ display: 'grid', gap: 16 }}>
          <Alert variant="info" title="Flows come first">
            When a message matches one of your bot flows (keyword, button, ad or link), the flow answers.
            The agent only picks up messages that no flow handles, and stays quiet after a chat has been
            handed to a person.
          </Alert>
          {!data.ai_configured && (
            <Alert variant="warning" title="AI isn't configured on this server">
              Set ANTHROPIC_API_KEY on the server to use the agent. Until then it stays silent and messages go
              to the inbox.
            </Alert>
          )}
          {error && <Alert variant="danger">{error}</Alert>}
          {notice && <Alert variant="success">{notice}</Alert>}

          <Tabs tabs={TABS} value={tab} onChange={setTab} variant="underline" ariaLabel="AI agent sections" />

          <div role="tabpanel" aria-label={TABS.find((t) => t.value === tab)?.label}>
            {tab === 'setup' && (
              <SetupTab
                draft={draft} set={set} enabled={enabled} saving={saving}
                onToggle={(on) => save({ is_enabled: on })}
              />
            )}
            {tab === 'knowledge' && <KnowledgeTab knowledge={data.knowledge} draft={draft} set={set} save={save} dirty={dirty} saving={saving} />}
            {tab === 'test' && <TestChatTab aiConfigured={data.ai_configured} dirty={dirty} ws={ws} />}
            {tab === 'performance' && <PerformanceTab ws={ws} />}
          </div>
        </div>
      )}
    </PageContainer>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Setup
// ─────────────────────────────────────────────────────────────────────────────
function SetupTab({ draft, set, enabled, saving, onToggle }) {
  const channels = draft.channels?.length ? draft.channels : ALL_CHANNELS;
  const [channelError, setChannelError] = useState('');

  function toggleChannel(channel, on) {
    const next = on ? [...new Set([...channels, channel])] : channels.filter((c) => c !== channel);
    if (!next.length) {
      setChannelError('Keep at least one channel. To stop the agent everywhere, turn it off above.');
      return;
    }
    setChannelError('');
    set({ channels: next.length === ALL_CHANNELS.length ? [] : next });
  }

  function toggleTool(tool, on) {
    const tools = new Set(draft.allowed_tools || []);
    if (on) tools.add(tool); else tools.delete(tool);
    set({ allowed_tools: Object.keys(TOOL_INFO).filter((t) => tools.has(t)) });
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card>
        <Card.Header
          title="Status"
          action={<Badge variant={enabled ? 'success' : 'default'} dot>{enabled ? 'On' : 'Off'}</Badge>}
        />
        <Card.Body>
          <Switch
            label="Answer messages with the AI agent"
            description="Takes effect immediately for new messages."
            checked={enabled}
            disabled={saving}
            onChange={(e) => onToggle(e.target.checked)}
          />
        </Card.Body>
      </Card>

      <Card>
        <Card.Header title="Personality" subtitle="How the agent introduces itself and sounds" />
        <Card.Body style={{ display: 'grid', gap: 14 }}>
          <Input label="Business name" value={draft.business_name} maxLength={200}
            placeholder="Acme Bakery" onChange={(e) => set({ business_name: e.target.value })} />
          <Textarea
            label="Instructions (persona)"
            hint="Who the agent is, what it helps with, anything it must always or never say."
            value={draft.persona} maxLength={4000} minRows={4}
            placeholder="You are the friendly assistant of Acme Bakery in Jaipur. Help customers choose cakes, take custom orders and answer questions about delivery."
            onChange={(e) => set({ persona: e.target.value })}
          />
          <Select label="Tone" options={TONES} value={draft.tone} onChange={(v) => set({ tone: v })} />
          <Textarea
            label="Greeting (optional)"
            hint="Sent once, before the first answer of a new chat."
            value={draft.greeting} maxLength={1000} minRows={2}
            placeholder="Hi! I'm Acme's assistant. How can I help?"
            onChange={(e) => set({ greeting: e.target.value })}
          />
        </Card.Body>
      </Card>

      <Card>
        <Card.Header title="Channels" subtitle="Where the agent answers" />
        <Card.Body style={{ display: 'grid', gap: 12 }}>
          {ALL_CHANNELS.map((c) => (
            <Switch
              key={c}
              label={<ChannelBadge channel={c} />}
              aria-label={`Answer on ${channelLabel(c)}`}
              checked={channels.includes(c)}
              onChange={(e) => toggleChannel(c, e.target.checked)}
            />
          ))}
          {channelError && <Alert variant="warning">{channelError}</Alert>}
        </Card.Body>
      </Card>

      <Card>
        <Card.Header title="Tools" subtitle="What the agent may do besides talking. Tools only ever act on the customer in the chat." />
        <Card.Body style={{ display: 'grid', gap: 14 }}>
          {Object.entries(TOOL_INFO).map(([tool, info]) => (
            <Switch
              key={tool}
              label={info.label}
              description={info.description}
              checked={(draft.allowed_tools || []).includes(tool)}
              onChange={(e) => toggleTool(tool, e.target.checked)}
            />
          ))}
          {(draft.allowed_tools || []).includes('lookup') && (
            <LookupsEditor lookups={draft.lookups || []} onChange={(lookups) => set({ lookups })} />
          )}
        </Card.Body>
      </Card>

      <Card>
        <Card.Header title="Limits" subtitle="Keep costs and long chats under control" />
        <Card.Body className="ai-agent-grid">
          <Input type="number" label="Max messages per conversation" min={1} max={500}
            hint="Then the chat is handed to your team."
            value={draft.max_turns_per_conversation}
            onChange={(e) => set({ max_turns_per_conversation: Number(e.target.value) || 1 })} />
          <Input type="number" label="Max tool uses per message" min={0} max={10}
            value={draft.max_tool_calls_per_turn}
            onChange={(e) => set({ max_tool_calls_per_turn: Math.max(0, Number(e.target.value) || 0) })} />
          <Input type="number" label="Monthly reply budget" min={1}
            hint="Leave empty for no limit."
            value={draft.monthly_message_budget ?? ''}
            onChange={(e) => set({ monthly_message_budget: e.target.value === '' ? null : Number(e.target.value) })} />
          <Select label="Model" options={TIERS} value={draft.model_tier} onChange={(v) => set({ model_tier: v })} />
          <Input label="Hand-off words" hint="Comma-separated. A message containing one goes straight to your team."
            value={(draft.handoff_keywords || []).join(', ')}
            onChange={(e) => set({ handoff_keywords: toList(e.target.value) })} />
        </Card.Body>
      </Card>

      <Card>
        <Card.Header title="Working hours" />
        <Card.Body style={{ display: 'grid', gap: 12 }}>
          <Switch
            label="Only answer during working hours"
            description="Outside these hours messages go to the inbox. With no days set, the agent is always on."
            checked={!!draft.working_hours_only}
            onChange={(e) => set({ working_hours_only: e.target.checked })}
          />
          {draft.working_hours_only && (
            <HoursEditor value={draft.business_hours || {}} onChange={(business_hours) => set({ business_hours })} />
          )}
        </Card.Body>
      </Card>
    </div>
  );
}

function LookupsEditor({ lookups, onChange }) {
  const update = (i, patch) => onChange(lookups.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <Alert variant="info">
        Use a URL your system serves over https, with placeholders in the path or query, e.g.
        https://shop.example.com/api/orders/{'{order_id}'}. Don't put passwords or API keys in the URL.
      </Alert>
      {lookups.map((l, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <Card key={i} padding="sm">
          <Card.Body className="ai-agent-grid">
            <Input label="Name" value={l.name} placeholder="order_status"
              onChange={(e) => update(i, { name: e.target.value })} />
            <Input label="What it returns" value={l.description} placeholder="Order status by order number"
              onChange={(e) => update(i, { description: e.target.value })} />
            <Input label="URL template" value={l.url_template}
              placeholder="https://shop.example.com/api/orders/{order_id}"
              onChange={(e) => update(i, { url_template: e.target.value })} />
            <Input label="Parameters" hint="Comma-separated, e.g. order_id" value={(l.params || []).join(', ')}
              onChange={(e) => update(i, { params: toList(e.target.value) })} />
            <div>
              <Button variant="ghost" size="sm" icon={Trash2} onClick={() => onChange(lookups.filter((_, j) => j !== i))}>
                Remove lookup
              </Button>
            </div>
          </Card.Body>
        </Card>
      ))}
      <div>
        <Button variant="secondary" size="sm" icon={Plus} disabled={lookups.length >= 10}
          onClick={() => onChange([...lookups, { name: '', description: '', url_template: 'https://', params: [] }])}>
          Add a lookup
        </Button>
      </div>
    </div>
  );
}

function HoursEditor({ value, onChange }) {
  const set = (day, patch) => {
    const next = { ...value, [day]: { ...(value[day] || {}), ...patch } };
    onChange(next);
  };
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <Input label="Time zone" hint="e.g. Asia/Kolkata" value={value.timezone || ''}
        onChange={(e) => onChange({ ...value, timezone: e.target.value })} />
      {WEEKDAYS.map((day) => {
        const cfg = value[day] || {};
        const open = !!(cfg.start && cfg.end) && !cfg.closed;
        return (
          <div key={day} className="ai-agent-hours-row">
            <Switch size="sm" label={day[0].toUpperCase() + day.slice(1)} checked={open}
              onChange={(e) => set(day, e.target.checked
                ? { start: cfg.start || '09:00', end: cfg.end || '18:00', closed: false }
                : { closed: true })} />
            {open && (
              <>
                <Input type="time" size="sm" aria-label={`${day} opens`} value={cfg.start}
                  onChange={(e) => set(day, { start: e.target.value })} />
                <Input type="time" size="sm" aria-label={`${day} closes`} value={cfg.end}
                  onChange={(e) => set(day, { end: e.target.value })} />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Knowledge
// ─────────────────────────────────────────────────────────────────────────────
function KnowledgeTab({ knowledge, draft, set, save, dirty, saving }) {
  const { pathname } = useLocation();
  const isAdminArea = pathname.startsWith('/admin');
  const k = knowledge || {};
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card>
        <Card.Header title="Knowledge base" subtitle="FAQs, price lists and policies the agent answers from" />
        <Card.Body style={{ display: 'grid', gap: 14 }}>
          <Switch
            label="Answer business questions from the knowledge base"
            description="When the knowledge base has no answer, the agent says so instead of guessing."
            checked={!!draft.use_knowledge}
            onChange={(e) => set({ use_knowledge: e.target.checked })}
          />
          <div className="ai-agent-meta">
            <span>{k.documents ?? 0} document{k.documents === 1 ? '' : 's'}</span>
            <span aria-hidden="true">·</span>
            <span>
              Semantic search:{' '}
              <Badge variant={k.semantic_search ? 'success' : 'default'} dot>
                {k.semantic_search ? 'on' : 'off'}
              </Badge>
            </span>
            {k.semantic_search && (
              <span>{k.indexed_documents ?? 0} of {k.documents ?? 0} indexed ({k.model})</span>
            )}
          </div>
          {!k.semantic_search && (
            <Alert variant="info">
              Search uses keywords and spelling-tolerant matching. A server admin can turn on semantic search
              (finds answers by meaning) by setting VOYAGE_API_KEY.
            </Alert>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {isAdminArea ? (
              <Button as={Link} to="/admin/bot-knowledge" variant="secondary" icon={BookOpen}>
                Open the knowledge base
              </Button>
            ) : (
              <span className="ai-agent-muted">Your agency manages the knowledge base.</span>
            )}
            {dirty && <Button icon={Save} onClick={() => save()} loading={saving}>Save changes</Button>}
          </div>
        </Card.Body>
      </Card>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Test chat (dry run)
// ─────────────────────────────────────────────────────────────────────────────

function TestChatTab({ aiConfigured, dirty, ws }) {
  const [channel, setChannel] = useState('whatsapp');
  const [messages, setMessages] = useState([]);   // {role, content, tool_calls?, handoff?}
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const endRef = useRef(null);

  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [messages, busy]);

  async function send(e) {
    e?.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    const history = messages.map(({ role, content }) => ({ role, content }));
    setMessages((m) => [...m, { role: 'user', content: message }]);
    setText('');
    setBusy(true);
    setError(null);
    try {
      const res = await aiAgentAPI.test({ message, channel, history }, ws);
      setMessages((m) => [...m, {
        role: 'assistant', content: res.data.reply, tool_calls: res.data.tool_calls || [],
        handoff: res.data.handoff,
      }]);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SplitLayout
      asideWidth={300}
      aside={(
        <Card>
          <Card.Header title="Test settings" />
          <Card.Body style={{ display: 'grid', gap: 12 }}>
            <Select
              label="Simulate a customer on"
              options={ALL_CHANNELS.map((c) => ({ value: c, label: channelLabel(c) }))}
              value={channel}
              onChange={(v) => { setChannel(v); setMessages([]); }}
            />
            <p className="ai-agent-muted">
              Nothing is sent or saved here: tools show what they <em>would</em> do. The AI call itself still
              counts towards your AI usage.
            </p>
            {dirty && <Alert variant="warning">You have unsaved changes. The test uses your saved settings.</Alert>}
            <Button variant="secondary" icon={RotateCcw} onClick={() => { setMessages([]); setError(null); }}
              disabled={!messages.length}>
              Start over
            </Button>
          </Card.Body>
        </Card>
      )}
    >
      <Card>
        <Card.Header title="Test chat" action={<ChannelBadge channel={channel} />} />
        <Card.Body>
          {!aiConfigured && (
            <Alert variant="warning">AI isn't configured on this server, so the test chat can't answer.</Alert>
          )}
          <div className="ai-agent-chat" aria-live="polite">
            {!messages.length && (
              <p className="ai-agent-muted">Write a message the way a customer would, e.g. “Do you deliver on Sundays?”</p>
            )}
            {messages.map((m, i) => (
              // eslint-disable-next-line react/no-array-index-key
              <div key={i} className={`ai-agent-chat__row ai-agent-chat__row--${m.role}`}>
                {(m.tool_calls || []).map((call, j) => <ToolCallCard key={j} call={call} />)}
                <div className={`ai-agent-chat__bubble ai-agent-chat__bubble--${m.role}`}>
                  <span className="sr-only">{m.role === 'user' ? 'Customer: ' : 'Agent: '}</span>
                  {m.content}
                </div>
                {m.handoff && <Badge variant="warning">Handed off to your team</Badge>}
              </div>
            ))}
            {busy && <div className="ai-agent-chat__row"><div className="ai-agent-chat__bubble ai-agent-chat__bubble--assistant">Typing…</div></div>}
            <div ref={endRef} />
          </div>
          {error && <Alert variant="danger" style={{ marginTop: 12 }}>{error}</Alert>}
          <form onSubmit={send} className="ai-agent-chat__composer">
            <Input aria-label="Message" placeholder="Type a customer message…" value={text}
              onChange={(e) => setText(e.target.value)} disabled={busy} maxLength={2000} />
            <Button type="submit" icon={Send} loading={busy} disabled={!text.trim() || !aiConfigured}>Send</Button>
          </form>
        </Card.Body>
      </Card>
    </SplitLayout>
  );
}


// ─────────────────────────────────────────────────────────────────────────────
// Performance
// ─────────────────────────────────────────────────────────────────────────────
const METRICS = [
  ['conversations', 'Conversations'],
  ['resolved_without_human', 'Resolved without a person'],
  ['handoffs', 'Handed off'],
  ['leads_captured', 'Leads captured'],
  ['tool_calls', 'Tool uses'],
  ['cost_usd', 'AI cost (USD)'],
];
const PERIODS = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
];

function PerformanceTab({ ws }) {
  const [days, setDays] = useState('30');
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    aiAgentAPI.stats({ days }, ws)
      .then((res) => { if (alive) setStats(res.data); })
      .catch((e) => { if (alive) setError(describeError(e)); });
    return () => { alive = false; };
  }, [days, ws]);

  const fmt = (key, v) => (key === 'cost_usd' ? `$${Number(v || 0).toFixed(2)}` : (v ?? 0).toLocaleString());

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ maxWidth: 240 }}>
        <Select label="Period" options={PERIODS} value={days} onChange={setDays} />
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      {stats && (
        <>
          <div className="ai-agent-stats">
            {ALL_CHANNELS.map((c) => (
              <Card key={c}>
                <Card.Header title={<ChannelBadge channel={c} />} />
                <Card.Body>
                  <dl className="ai-agent-dl">
                    {METRICS.map(([key, label]) => (
                      <div key={key}>
                        <dt>{label}</dt>
                        <dd>{fmt(key, stats.by_channel?.[c]?.[key])}</dd>
                      </div>
                    ))}
                  </dl>
                </Card.Body>
              </Card>
            ))}
            <Card>
              <Card.Header title={<span className="ai-agent-total"><Bot size={14} aria-hidden="true" /> All channels</span>} />
              <Card.Body>
                <dl className="ai-agent-dl">
                  {METRICS.map(([key, label]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>{fmt(key, stats.total?.[key])}</dd>
                    </div>
                  ))}
                </dl>
              </Card.Body>
            </Card>
          </div>
          <p className="ai-agent-muted">
            Replies this month: {stats.messages_this_month}
            {stats.monthly_message_budget != null ? ` of ${stats.monthly_message_budget}` : ' (no monthly limit)'}.
          </p>
        </>
      )}
    </div>
  );
}
