/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * TestModeDrawer — slide-in panel that lets the editor fire a test run of
 * the current flow, simulated as WhatsApp or Telegram.
 *
 * Flow:
 *   1. Pick "Simulate as": WhatsApp (enter a tester phone) or Telegram (pick
 *      one of your Telegram contacts — a bot can only message people who
 *      wrote to it first).
 *   2. POST /bot-flows/<id>/test/ — server creates a BotConversation, runs
 *      the engine synchronously to the first wait point. Messages really go
 *      out through the connected WhatsApp number / Telegram bot.
 *   3. Drawer polls /bot-conversations/<conv_id>/ every 1.5s for the
 *      audit trail (steps[]) and renders them as chat bubbles.
 *   4. User can Stop the test (POST /bot-conversations/<id>/end/) or
 *      tap "Restart" to fire a fresh run.
 */
import { useEffect, useRef, useState } from 'react';
import {
  X, PlayCircle, RefreshCw, StopCircle, Sparkles, User, Bot,
} from 'lucide-react';

import Alert from '../ui/Alert';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import ChannelBadge, { contactDisplayName } from '../ui/ChannelBadge';
import Input from '../ui/Input';
import SegmentedTabs from '../ui/SegmentedTabs';
import Select from '../ui/Select';
import { flowChannels } from './RunsOn';
import { botAPI, botConversationAPI, whatsappAPI } from '../../services/api';
import toast from '../ui/toast';

const POLL_INTERVAL_MS = 1500;
const ABANDON_AFTER_MS = 5 * 60 * 1000;  // stop polling after 5min idle

const STATUS_VARIANT = { active: 'success', completed: 'success', failed: 'danger', handed_off: 'info' };

export default function TestModeDrawer({ flow, onClose }) {
  const [channel, setChannel]       = useState(localStorage.getItem('bot_test_channel') === 'telegram' ? 'telegram' : 'whatsapp');
  const [phone, setPhone]           = useState(localStorage.getItem('bot_test_phone') || '');
  const [tgContacts, setTgContacts] = useState(null);   // null = not loaded
  const [tgContact, setTgContact]   = useState(localStorage.getItem('bot_test_tg_contact') || '');
  const [conv,  setConv]            = useState(null);
  const [steps, setSteps]           = useState([]);
  const [running, setRunning]       = useState(false);
  const [busy, setBusy]             = useState(false);
  const scrollRef = useRef(null);
  const pollTimer = useRef(null);
  const lastActivityAt = useRef(Date.now());

  // Only offer the channels this flow runs on (Click-to-WhatsApp ad flows and
  // flows limited in "Runs on" can't be tested on the other one).
  const runsOn = flowChannels(flow);
  const ctwaOnly = flow?.trigger_type === 'ctwa_ad';
  useEffect(() => {
    if (!runsOn.includes(channel)) setChannel(runsOn[0] || 'whatsapp');
  }, [runsOn.join(","), channel]); // eslint-disable-line

  // Auto-scroll on new steps
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [steps.length]);

  // Cleanup poll on unmount
  useEffect(() => () => stopPolling(), []);

  // Telegram testers = this workspace's Telegram contacts
  useEffect(() => {
    if (channel !== 'telegram' || tgContacts !== null) return;
    whatsappAPI.contacts.list({ channel: 'telegram' })
      .then((r) => setTgContacts(r.data?.results || r.data || []))
      .catch(() => setTgContacts([]));
  }, [channel, tgContacts]);

  function pickChannel(c) {
    setChannel(c);
    localStorage.setItem('bot_test_channel', c);
  }

  function stopPolling() {
    if (pollTimer.current) {
      clearTimeout(pollTimer.current);
      pollTimer.current = null;
    }
  }

  function poll(convId) {
    botConversationAPI.get(convId)
      .then((r) => {
        const c = r.data;
        const newSteps = c.steps || [];
        if (newSteps.length !== steps.length) lastActivityAt.current = Date.now();
        setSteps(newSteps);
        setConv(c);
        const stillRunning = c.status === 'active';
        setRunning(stillRunning);

        const idleFor = Date.now() - lastActivityAt.current;
        if (stillRunning && idleFor < ABANDON_AFTER_MS) {
          pollTimer.current = setTimeout(() => poll(convId), POLL_INTERVAL_MS);
        }
      })
      .catch(() => {
        // transient — keep trying
        if (running) pollTimer.current = setTimeout(() => poll(convId), POLL_INTERVAL_MS * 2);
      });
  }

  async function start() {
    let payload;
    if (channel === 'telegram') {
      if (!tgContact) { toast.error('Pick a Telegram contact'); return; }
      localStorage.setItem('bot_test_tg_contact', tgContact);
      payload = { channel: 'telegram', contact_id: Number(tgContact) };
    } else {
      if (!phone.trim()) { toast.error('Enter a phone number'); return; }
      localStorage.setItem('bot_test_phone', phone.trim());
      payload = { phone: phone.trim() };
    }
    setBusy(true); setSteps([]);
    stopPolling();
    try {
      const r = await botAPI.test(flow.id, payload.phone || '', payload);
      const convId = r.data?.conversation_id;
      if (!convId) throw new Error('No conversation_id returned');
      lastActivityAt.current = Date.now();
      setRunning(true);
      poll(convId);
    } catch (e) {
      toast.error(e?.response?.data?.error || 'Could not start test run');
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    if (!conv?.id) return;
    stopPolling();
    try { await botConversationAPI.end(conv.id); } catch { /* already ended */ }
    setRunning(false);
    botConversationAPI.get(conv.id).then((r) => setConv(r.data)).catch(() => {});
  }

  const tgOptions = (tgContacts || []).map((c) => ({ value: String(c.id), label: contactDisplayName(c) }));
  const vars = Object.entries(conv?.variables || {}).filter(([k]) => !k.startsWith('_'));

  return (
    <aside className="test-drawer" aria-label="Test mode">
      <header className="test-drawer__head">
        <span className="test-drawer__icon" aria-hidden="true"><PlayCircle size={14} strokeWidth={2.4} /></span>
        <div className="test-drawer__title">
          <div className="mini-stat__label">Test mode</div>
          <strong>{flow?.name || 'Flow'}</strong>
        </div>
        <Button variant="ghost" size="sm" icon={X} onClick={onClose} aria-label="Close" />
      </header>

      <div className="test-drawer__setup">
        <div className="test-drawer__row">
          <span className="table-muted">Simulate as</span>
          <SegmentedTabs
            compact
            active={channel}
            onChange={pickChannel}
            items={[
              { id: 'whatsapp', label: 'WhatsApp', disabled: !runsOn.includes('whatsapp') },
              { id: 'telegram', label: 'Telegram', disabled: !runsOn.includes('telegram') },
            ]}
          />
        </div>
        {ctwaOnly && (
          <p className="table-muted">Click-to-WhatsApp ad flows only run on WhatsApp.</p>
        )}
        {!ctwaOnly && runsOn.length === 1 && (
          <p className="table-muted">This flow is set to run on {runsOn[0] === 'telegram' ? 'Telegram' : 'WhatsApp'} only (Publish → Runs on).</p>
        )}

        <div className="test-drawer__row">
          <div className="filter-row__grow">
            {channel === 'telegram' ? (
              <Select
                aria-label="Telegram contact"
                placeholder={tgContacts === null ? 'Loading…' : 'Pick a Telegram contact'}
                options={tgOptions}
                value={tgContact}
                onChange={setTgContact}
                searchable={tgOptions.length > 8}
              />
            ) : (
              <Input aria-label="Tester phone (E.164)" value={phone} placeholder="+91 9876543210"
                onChange={(e) => setPhone(e.target.value)} />
            )}
          </div>
          {!running ? (
            <Button loading={busy} icon={steps.length ? RefreshCw : PlayCircle} onClick={start}>
              {steps.length ? 'Restart' : 'Run'}
            </Button>
          ) : (
            <Button variant="danger" icon={StopCircle} onClick={stop}>Stop</Button>
          )}
        </div>
        {channel === 'telegram' && tgContacts?.length === 0 && (
          <Alert variant="info">
            No Telegram contacts yet. Open your bot in Telegram and send it any message, then reopen test mode.
          </Alert>
        )}
        {conv && (
          <div className="table-badges">
            <span className="table-muted">Conversation #{conv.id}</span>
            <Badge size="sm" variant={STATUS_VARIANT[conv.status] || 'default'}>{conv.status}</Badge>
            <ChannelBadge channel={conv.contact_channel || channel} size="sm" />
          </div>
        )}
      </div>

      <div ref={scrollRef} className="test-drawer__log">
        {steps.length === 0 && !running && <Empty channel={channel} />}
        <ol className="conv-timeline">
          {steps.map((s, i) => <StepRow key={s.id || i} step={s} channel={conv?.contact_channel || channel} />)}
        </ol>
        {running && (
          <div className="table-muted test-drawer__thinking">
            <Sparkles size={11} className="ai-loading-pulse" aria-hidden="true" /> Bot is thinking…
          </div>
        )}
      </div>

      {vars.length > 0 && (
        <div className="test-drawer__vars">
          <div className="mini-stat__label">Variables collected</div>
          <div className="table-badges">
            {vars.map(([k, v]) => (
              <Badge key={k} size="sm">
                {k}=<strong>{typeof v === 'object' ? JSON.stringify(v).slice(0, 40) : String(v).slice(0, 40)}</strong>
              </Badge>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}

function StepRow({ step, channel }) {
  const isUser = step.direction === 'user_to_bot';
  const isSystem = step.direction === 'system';
  const text = stepText(step);

  if (isSystem) {
    return (
      <li className="conv-step conv-step--system">
        <Badge size="sm">{step.node_type}{text ? ` · ${text.slice(0, 50)}` : ''}</Badge>
      </li>
    );
  }

  return (
    <li className={`conv-step ${isUser ? 'conv-step--user' : 'conv-step--bot'}`}>
      <span className="conv-step__avatar" aria-hidden="true">{isUser ? <User size={11} /> : <Bot size={11} />}</span>
      <div className={`conv-bubble conv-bubble--${isUser ? 'user' : channel}`}>
        {text || <em className="table-muted">({step.node_type})</em>}
      </div>
    </li>
  );
}

function stepText(s) {
  const p = s.payload || {};
  if (p.text)    return p.text;
  if (p.body)    return p.body + (p.buttons ? `\n${p.buttons.map((b) => `[${b.title}]`).join('  ')}` : '');
  if (p.caption) return p.caption + (p.link ? `\n${p.link}` : '');
  if (p.template_name) return `📨 ${p.template_name}`;
  return '';
}

function Empty({ channel }) {
  return (
    <div className="test-drawer__empty">
      {channel === 'telegram' ? (
        <>
          <p>Pick a Telegram contact above and click Run.</p>
          <p className="table-muted">
            The bot replies through your connected Telegram bot. On Telegram, templates go out as plain text,
            lists become buttons, and there is no 24-hour window.
          </p>
        </>
      ) : (
        <>
          <p>Enter a phone number above and click Run.</p>
          <p className="table-muted">
            Use a real WhatsApp number you control — the bot will message it through your connected WhatsApp account.
          </p>
        </>
      )}
    </div>
  );
}
