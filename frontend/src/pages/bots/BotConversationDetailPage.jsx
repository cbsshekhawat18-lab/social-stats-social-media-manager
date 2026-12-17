/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * BotConversationDetailPage — full step-by-step view of a BotConversation
 * (a flow run or an AI agent chat, on WhatsApp or Telegram).
 *
 * Layout: header (contact + channel + status) → action bar (handoff / end) →
 * 2-column body: timeline (left, big) + variables panel (right).
 */
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  User, Bot, RefreshCw, UserPlus, StopCircle, Sparkles, Wand2, Copy,
} from 'lucide-react';

import PageContainer from '../../components/layout/PageContainer';
import PageHeader from '../../components/layout/PageHeader';
import SplitLayout from '../../components/layout/SplitLayout';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ChannelBadge, { contactDisplayName, normalizeChannel } from '../../components/ui/ChannelBadge';
import EmptyState from '../../components/ui/EmptyState';
import ToolCallCard from '../messaging/ToolCallCard';
import { StatusBadge, conversationSource } from './BotConversationsPage';
import { botConversationAPI } from '../../services/api';
import toast from '../../components/ui/toast';

export default function BotConversationDetailPage() {
  const { id } = useParams();
  const [conv,    setConv]    = useState(null);
  const [loading, setLoading] = useState(true);

  function load() {
    setLoading(true);
    botConversationAPI.get(id)
      .then((r) => setConv(r.data))
      .catch(() => toast.error('Could not load conversation'))
      .finally(() => setLoading(false));
  }
  useEffect(load, [id]);

  // Auto-refresh every 3s while active
  useEffect(() => {
    if (!conv || conv.status !== 'active') return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [conv?.status]); // eslint-disable-line

  async function handoff() {
    try {
      await botConversationAPI.handoff(id, {});
      toast.success('Handed off to a teammate');
      load();
    } catch (e) {
      toast.error(e?.response?.data?.error || 'Could not hand off');
    }
  }
  async function end() {
    if (!window.confirm('Force-end this conversation?')) return;
    try {
      await botConversationAPI.end(id);
      toast.success('Conversation ended');
      load();
    } catch (e) {
      toast.error(e?.response?.data?.error || 'Could not end');
    }
  }

  if (!conv) {
    return (
      <PageContainer width="lg">
        <PageHeader title="Conversation" backHref="/admin/conversations" />
        <Card><p className="table-muted">{loading ? 'Loading…' : 'This conversation could not be loaded.'}</p></Card>
      </PageContainer>
    );
  }

  const channel = normalizeChannel(conv.contact_channel) || 'whatsapp';
  const isAgent = conv.triggered_via === 'ai_agent';
  const cleanVars = Object.entries(conv.variables || {}).filter(([k]) => !k.startsWith('_'));
  const meta = [
    <ChannelBadge key="ch" channel={channel} size="sm" />,
    channel !== 'telegram' && conv.contact_phone ? <code key="phone">{conv.contact_phone}</code> : null,
    <span key="src">{isAgent ? 'AI agent' : <>Flow: <strong>{conversationSource(conv)}</strong></>}</span>,
    !isAgent ? <span key="via">Triggered via <code>{conv.triggered_via}</code></span> : null,
  ].filter(Boolean);

  return (
    <PageContainer width="lg">
      <PageHeader
        title={contactDisplayName(conv) || `Contact #${conv.contact}`}
        backHref="/admin/conversations"
        meta={meta}
        actions={(
          <span className="table-badges">
            <StatusBadge status={conv.status} />
            {conv.ai_takeover_active && !isAgent && <Badge variant="brand" size="sm">AI takeover active</Badge>}
          </span>
        )}
      />

      <div style={{ display: 'grid', gap: 16 }}>
        <div className="table-badges">
          <Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>Refresh</Button>
          {conv.status === 'active' && (
            <>
              <Button size="sm" icon={UserPlus} onClick={handoff}>Hand off to a person</Button>
              <Button variant="danger" size="sm" icon={StopCircle} onClick={end}>End conversation</Button>
            </>
          )}
          {conv.lead && (
            <Button as={Link} to={`/admin/leads/${conv.lead}`} variant="ghost" size="sm" icon={Bot}>
              View captured lead
            </Button>
          )}
        </div>

        <SplitLayout
          asideWidth={300}
          aside={(
            <div style={{ display: 'grid', gap: 12 }}>
              {conv.status === 'handed_off' && <AISuggestions conversationId={conv.id} channel={channel} />}

              <Card padding="sm">
                <Card.Header title="Variables" />
                {cleanVars.length === 0 ? (
                  <p className="table-muted">None collected yet.</p>
                ) : (
                  <dl className="kv-list">
                    {cleanVars.map(([k, v]) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </Card>

              {conv.trigger_metadata && Object.keys(conv.trigger_metadata).length > 0 && (
                <Card padding="sm">
                  <Card.Header title="Trigger source" />
                  <pre className="ai-agent-tool__body">{JSON.stringify(conv.trigger_metadata, null, 2)}</pre>
                </Card>
              )}

              {conv.path_history && conv.path_history.length > 0 && (
                <Card padding="sm">
                  <Card.Header title="Path so far" />
                  <div className="table-badges">
                    {conv.path_history.map((nodeId, i) => <Badge key={i} size="sm">{nodeId}</Badge>)}
                  </div>
                </Card>
              )}
            </div>
          )}
        >
          <Card>
            <Card.Header title="Timeline" subtitle={`${conv.steps?.length || 0} steps`} />
            {(conv.steps || []).length === 0 ? (
              <EmptyState compact icon={Sparkles} title="No steps recorded" />
            ) : (
              <ol className="conv-timeline">
                {conv.steps.map((s) => <Step key={s.id} step={s} channel={channel} />)}
              </ol>
            )}
          </Card>
        </SplitLayout>
      </div>
    </PageContainer>
  );
}

const TOOL_NODE = 'ai_tool';

// Node types read as words ("ask_question" → "ask question"); the agent's own
// steps read "AI agent".
function nodeLabel(type) {
  if (type === 'ai_agent') return 'AI agent';
  return String(type || '').replace(/_/g, ' ');
}

function Step({ step, channel }) {
  const isUser = step.direction === 'user_to_bot';
  const isSystem = step.direction === 'system';
  const text = (step.payload?.text || step.payload?.body || step.payload?.caption || '').toString();
  const Icon = isUser ? User : Bot;

  if (isSystem && step.node_type === TOOL_NODE && step.payload?.tool) {
    return <li className="conv-step conv-step--system"><ToolCallCard call={step.payload} /></li>;
  }
  if (isSystem && step.payload?.note === 'ai_agent_handoff') {
    return (
      <li className="conv-step conv-step--system">
        <Badge size="sm" variant="warning">AI agent handed the chat to a person</Badge>
      </li>
    );
  }
  if (isSystem) {
    return (
      <li className="conv-step conv-step--system">
        <Badge size="sm" variant={step.payload?.error ? 'danger' : 'default'}>
          {nodeLabel(step.node_type)}{step.payload?.error ? ` · ${step.payload.error}` : ''}
        </Badge>
      </li>
    );
  }

  return (
    <li className={`conv-step ${isUser ? 'conv-step--user' : 'conv-step--bot'}`}>
      <span className="conv-step__avatar" aria-hidden="true"><Icon size={12} /></span>
      <div className={`conv-bubble conv-bubble--${isUser ? 'user' : channel}`}>
        <div className="conv-bubble__type">
          {isUser && step.node_type === 'ai_agent' ? 'Customer' : nodeLabel(step.node_type)}
        </div>
        {text || <em className="table-muted">(no text)</em>}
        {step.payload?.buttons && (
          <div className="conv-bubble__buttons">
            {step.payload.buttons.map((b, i) => <span key={i}>{b.title}</span>)}
          </div>
        )}
        <div className="conv-bubble__time">
          {step.created_at ? new Date(step.created_at).toLocaleTimeString() : ''}
        </div>
      </div>
    </li>
  );
}

function AISuggestions({ conversationId, channel }) {
  const [items, setItems] = useState([]);
  const [busy, setBusy]   = useState(false);
  const appName = channel === 'telegram' ? 'Telegram' : 'WhatsApp';

  async function fetchSuggestions() {
    setBusy(true);
    try {
      const r = await botConversationAPI.suggestReplies(conversationId);
      setItems(r.data?.suggestions || []);
    } catch (e) {
      toast.error(e?.response?.data?.error || 'Could not get suggestions');
    } finally { setBusy(false); }
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Copied — paste into ${appName}`);
    } catch {
      toast.error('Could not copy');
    }
  }

  return (
    <Card padding="sm">
      <Card.Header title={<span className="table-badges"><Wand2 size={13} aria-hidden="true" /> AI reply suggestions</span>} />
      {items.length === 0 ? (
        <Button fullWidth size="sm" icon={Sparkles} loading={busy} onClick={fetchSuggestions}>
          {busy ? 'Thinking…' : 'Suggest 3 replies'}
        </Button>
      ) : (
        <div style={{ display: 'grid', gap: 6 }}>
          {items.map((s, i) => (
            <Button key={i} variant="secondary" size="sm" icon={Copy} onClick={() => copy(s)} className="conv-suggestion">
              {s}
            </Button>
          ))}
          <Button variant="ghost" size="sm" icon={RefreshCw} loading={busy} onClick={fetchSuggestions}>
            {busy ? 'Refreshing…' : 'Get fresh suggestions'}
          </Button>
        </div>
      )}
    </Card>
  );
}
