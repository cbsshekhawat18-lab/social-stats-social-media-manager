/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * TelegramSettingsPage — connect one Telegram bot to the workspace.
 *
 * The token from @BotFather is sent once and stored encrypted; the API never
 * returns it. Once connected the page shows the bot's @username and t.me link,
 * lets the user test it, register the webhook again, or disconnect.
 */
import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Copy, ExternalLink, Loader2, RefreshCw, Trash2 } from 'lucide-react';

import PageHeader from '../components/layout/PageHeader';
import { telegramAPI } from '../services/api';

const COLORS = {
  primary: '#229ED9',
  border: 'var(--border-default)', text: 'var(--text-primary)', muted: 'var(--text-secondary)',
  success: '#15803d', danger: '#dc2626',
};

// DRF answers {detail} or {field: [messages]} — turn it into one readable line.
export function describeError(e) {
  const data = e?.response?.data;
  if (!data) return e?.message || 'Something went wrong.';
  if (typeof data === 'string') return data;
  if (data.detail) return String(data.detail);
  const lines = Object.values(data).map((m) => (Array.isArray(m) ? m.join(' ') : String(m)));
  return lines.join('\n') || 'Something went wrong.';
}

export default function TelegramSettingsPage() {
  const [bot, setBot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState('');            // 'connect' | 'test' | 'refresh' | 'disconnect'
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);      // { ok, text }
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await telegramAPI.get();
      setBot(res.data?.connected ? res.data.bot : null);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function run(kind, fn) {
    setBusy(kind);
    setError(null);
    setResult(null);
    try {
      await fn();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy('');
    }
  }

  const connect = () => run('connect', async () => {
    const res = await telegramAPI.connect(token.trim());
    setBot(res.data.bot);
    setToken('');
  });

  const test = () => run('test', async () => {
    try {
      const res = await telegramAPI.test();
      const hook = res.data.webhook || {};
      const parts = [`Connected as @${res.data.bot?.username}.`];
      parts.push(hook.registered ? 'Webhook is registered.' : 'Webhook is not registered.');
      if (hook.pending_updates) parts.push(`${hook.pending_updates} update(s) waiting.`);
      if (hook.last_error) parts.push(`Telegram reports: ${hook.last_error}`);
      setResult({ ok: !!hook.registered, text: parts.join(' ') });
    } catch (e) {
      setResult({ ok: false, text: describeError(e) });
    }
  });

  const refresh = () => run('refresh', async () => {
    try {
      const res = await telegramAPI.refreshWebhook();
      setBot(res.data.bot);
      setResult({ ok: true, text: 'Webhook registered with Telegram.' });
    } catch (e) {
      const saved = e?.response?.data?.bot;
      if (!saved) throw e;
      setBot(saved);                                   // last_error says what went wrong
      setResult({ ok: false, text: saved.last_error || 'Telegram did not accept the webhook.' });
    }
  });

  const disconnect = () => {
    if (!window.confirm('Disconnect this Telegram bot? Contacts and conversations stay, but the bot stops answering until you connect it again.')) return;
    run('disconnect', async () => {
      await telegramAPI.disconnect();
      setBot(null);
    });
  };

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(bot.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  }

  return (
    <div style={{ paddingBottom: 32 }}>
      <PageHeader
        title="Telegram Bot"
        subtitle="Run your bot flows on Telegram, next to WhatsApp"
      />

      <div style={{ padding: '0 16px', display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 720 }}>
        <section style={card}>
          <header style={cardHeader}>
            <h3 style={cardTitle}>Bot</h3>
            {bot && (
              <span style={{ ...pill, background: '#dcfce7', color: COLORS.success }}>
                <CheckCircle2 size={12} /> Connected
              </span>
            )}
          </header>

          <div style={cardBody}>
            {loading ? (
              <p style={muted}>Loading…</p>
            ) : bot ? (
              <>
                <KV label="Username" value={`@${bot.bot_username}`} />
                {bot.bot_name && <KV label="Name" value={bot.bot_name} />}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0', fontSize: 13 }}>
                  <span style={{ color: COLORS.muted }}>Link</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <a href={bot.link} target="_blank" rel="noopener noreferrer" style={{ color: COLORS.primary, fontWeight: 600 }}>
                      {bot.link} <ExternalLink size={12} style={{ verticalAlign: '-1px' }} />
                    </a>
                    <button onClick={copyLink} style={btnSmall} aria-label="Copy link">
                      <Copy size={12} /> {copied ? 'Copied' : 'Copy'}
                    </button>
                  </span>
                </div>
                <KV
                  label="Webhook"
                  value={bot.webhook_set_at ? `Registered ${new Date(bot.webhook_set_at).toLocaleString()}` : 'Not registered'}
                />
                {bot.last_error && (
                  <div style={{ ...notice, ...warn }} role="status">
                    <AlertCircle size={14} style={{ flexShrink: 0 }} /> <span>{bot.last_error}</span>
                  </div>
                )}
                <p style={{ ...muted, marginTop: 12 }}>
                  Share <code style={code}>{bot.link}?start=CODE</code> to start a flow whose trigger is a
                  link referral with that code.
                </p>
                <div style={actions}>
                  <button onClick={test} disabled={!!busy} style={btnSecondary}>
                    {busy === 'test' ? <Loader2 size={14} className="spin" /> : null} Test
                  </button>
                  <button onClick={refresh} disabled={!!busy} style={btnSecondary}>
                    <RefreshCw size={14} className={busy === 'refresh' ? 'spin' : undefined} /> Re-register webhook
                  </button>
                  <button onClick={disconnect} disabled={!!busy} style={{ ...btnSecondary, color: COLORS.danger, borderColor: '#fecaca' }}>
                    <Trash2 size={14} /> Disconnect
                  </button>
                </div>
              </>
            ) : (
              <>
                <ol style={{ ...muted, paddingLeft: 18, margin: '0 0 12px', lineHeight: 1.6 }}>
                  <li>Open <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer" style={{ color: COLORS.primary }}>@BotFather</a> in Telegram and send <code style={code}>/newbot</code>.</li>
                  <li>Pick a name and a username ending in <code style={code}>bot</code>.</li>
                  <li>Paste the token BotFather gives you below.</li>
                </ol>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
                  <span style={miniLabel}>Bot token</span>
                  <input
                    type="password" value={token} onChange={(e) => setToken(e.target.value)}
                    placeholder="123456789:AA…" autoComplete="new-password" style={input}
                  />
                  <span style={{ fontSize: 11, color: COLORS.muted }}>
                    Stored encrypted. For security it is never shown again.
                  </span>
                </label>
                <div style={actions}>
                  <button onClick={connect} disabled={!!busy || !token.trim()} style={btnPrimary}>
                    {busy === 'connect' ? <Loader2 size={14} className="spin" /> : null}
                    {busy === 'connect' ? 'Connecting…' : 'Connect'}
                  </button>
                </div>
              </>
            )}

            {error && (
              <div style={{ ...notice, ...bad }} role="alert">
                <AlertCircle size={14} style={{ flexShrink: 0 }} /> <span style={{ whiteSpace: 'pre-line' }}>{error}</span>
              </div>
            )}
            {result && (
              <div style={{ ...notice, ...(result.ok ? good : bad) }} role="status">
                {result.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                <span>{result.text}</span>
              </div>
            )}
          </div>
        </section>

        <section style={card}>
          <header style={cardHeader}><h3 style={cardTitle}>How it works</h3></header>
          <div style={cardBody}>
            <ul style={{ ...muted, paddingLeft: 18, margin: 0, lineHeight: 1.6 }}>
              <li>Your published bot flows answer Telegram users too. Limit a flow with <strong>Runs on</strong> when you publish it.</li>
              <li>Buttons and lists appear as tappable buttons under the message. There is no 24-hour window.</li>
              <li>Messages the bot doesn't handle land in the unified Inbox, where you can reply.</li>
              <li>Users can send <code style={code}>/stop</code> to opt out and <code style={code}>/start</code> to opt back in.</li>
              <li>Only private chats are answered; groups and channels are ignored.</li>
            </ul>
          </div>
        </section>
      </div>

      <style>{`.spin { animation: spin 1s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

function KV({ label, value }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', fontSize: 13 }}>
      <span style={{ color: COLORS.muted }}>{label}</span>
      <span style={{ fontWeight: 600, color: COLORS.text }}>{value}</span>
    </div>
  );
}

const card = { background: 'var(--surface-card)', border: `1px solid ${COLORS.border}`, borderRadius: 12 };
const cardHeader = {
  padding: '14px 16px', borderBottom: `1px solid ${COLORS.border}`,
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
};
const cardTitle = { margin: 0, fontSize: 14, fontWeight: 700, color: COLORS.text };
const cardBody = { padding: 16 };
const muted = { margin: 0, color: COLORS.muted, fontSize: 13 };
const actions = { display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' };
const miniLabel = {
  display: 'block', fontSize: 12, fontWeight: 600, color: COLORS.muted,
  textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 2,
};
const input = {
  width: '100%', padding: '10px 12px', borderRadius: 8,
  border: `1px solid ${COLORS.border}`, fontSize: 14, color: COLORS.text,
  outline: 'none', boxSizing: 'border-box', fontFamily: 'monospace',
};
const btnPrimary = {
  display: 'inline-flex', alignItems: 'center', gap: 6,
  padding: '10px 18px', borderRadius: 10, border: 'none',
  background: 'linear-gradient(135deg, #2AABEE, #229ED9)', color: '#fff',
  fontWeight: 600, fontSize: 13, cursor: 'pointer',
};
const btnSecondary = {
  display: 'inline-flex', alignItems: 'center', gap: 6,
  padding: '9px 14px', borderRadius: 8, border: `1px solid ${COLORS.border}`,
  background: 'var(--surface-card)', color: COLORS.text, fontWeight: 600, fontSize: 13, cursor: 'pointer',
};
const btnSmall = { ...btnSecondary, padding: '4px 8px', fontSize: 12 };
const notice = {
  display: 'flex', alignItems: 'center', gap: 8,
  marginTop: 10, padding: '8px 12px', borderRadius: 8, border: '1px solid', fontSize: 12,
};
const good = { background: '#f0fdf4', color: COLORS.success, borderColor: '#bbf7d0' };
const bad = { background: '#fef2f2', color: '#b91c1c', borderColor: '#fecaca' };
const warn = { background: '#fffbeb', color: '#92400e', borderColor: '#fde68a' };
const pill = {
  display: 'inline-flex', alignItems: 'center', gap: 4,
  padding: '3px 10px', borderRadius: 999, fontSize: 11, fontWeight: 600,
};
const code = {
  background: 'var(--surface-sunken)', padding: '1px 6px', borderRadius: 4,
  fontSize: 12, fontFamily: 'monospace',
};
