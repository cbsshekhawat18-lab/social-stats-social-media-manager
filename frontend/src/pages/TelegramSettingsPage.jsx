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
import { Copy, ExternalLink, RefreshCw, Trash2 } from 'lucide-react';

import PageContainer from '../components/layout/PageContainer';
import PageHeader from '../components/layout/PageHeader';
import Alert from '../components/ui/Alert';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import Card from '../components/ui/Card';
import Input from '../components/ui/Input';
import { telegramAPI } from '../services/api';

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
    <PageContainer width="sm">
      <PageHeader
        title="Telegram Bot"
        subtitle="Run your bot flows on Telegram, next to WhatsApp"
      />

      <div style={stack16}>
        <Card>
          <Card.Header
            title="Bot"
            action={bot ? <Badge variant="success" dot>Connected</Badge> : null}
          />
          <Card.Body style={stack}>
            {loading ? (
              <p style={muted}>Loading…</p>
            ) : bot ? (
              <>
                <dl style={kvList}>
                  <dt style={kvLabel}>Username</dt><dd style={kvValue}>@{bot.bot_username}</dd>
                  {bot.bot_name && (<><dt style={kvLabel}>Name</dt><dd style={kvValue}>{bot.bot_name}</dd></>)}
                  <dt style={kvLabel}>Link</dt>
                  <dd style={kvValue}>
                    <a href={bot.link} target="_blank" rel="noopener noreferrer" style={link}>
                      {bot.link} <ExternalLink size={12} aria-hidden style={{ verticalAlign: '-1px' }} />
                    </a>
                  </dd>
                  <dt style={kvLabel}>Webhook</dt>
                  <dd style={kvValue}>
                    {bot.webhook_set_at ? `Registered ${new Date(bot.webhook_set_at).toLocaleString()}` : 'Not registered'}
                  </dd>
                </dl>

                {bot.last_error && <Alert variant="warning">{bot.last_error}</Alert>}

                <p style={muted}>
                  Share <code style={code}>{bot.link}?start=CODE</code> to start a flow whose trigger is a
                  link referral with that code.
                </p>

                <div style={row}>
                  <Button variant="secondary" onClick={test} loading={busy === 'test'} disabled={!!busy && busy !== 'test'}>
                    Test
                  </Button>
                  <Button variant="secondary" icon={RefreshCw} onClick={refresh} loading={busy === 'refresh'} disabled={!!busy && busy !== 'refresh'}>
                    Re-register webhook
                  </Button>
                  <Button variant="secondary" icon={Copy} onClick={copyLink} aria-label="Copy link">
                    {copied ? 'Copied' : 'Copy link'}
                  </Button>
                  <Button variant="danger" icon={Trash2} onClick={disconnect} loading={busy === 'disconnect'} disabled={!!busy && busy !== 'disconnect'}>
                    Disconnect
                  </Button>
                </div>
              </>
            ) : (
              <>
                <ol style={{ ...muted, paddingLeft: 18 }}>
                  <li>Open <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer" style={link}>@BotFather</a> in Telegram and send <code style={code}>/newbot</code>.</li>
                  <li>Pick a name and a username ending in <code style={code}>bot</code>.</li>
                  <li>Paste the token BotFather gives you below.</li>
                </ol>
                <Input
                  label="Bot token"
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="123456789:AA…"
                  autoComplete="new-password"
                  hint="Stored encrypted. For security it is never shown again."
                />
                <div style={row}>
                  <Button onClick={connect} loading={busy === 'connect'} disabled={!token.trim() || (!!busy && busy !== 'connect')}>
                    Connect
                  </Button>
                </div>
              </>
            )}

            {error && <Alert variant="danger">{error}</Alert>}
            {result && <Alert variant={result.ok ? 'success' : 'danger'}>{result.text}</Alert>}
          </Card.Body>
        </Card>

        <Card>
          <Card.Header title="How it works" />
          <Card.Body>
            <ul style={{ ...muted, paddingLeft: 18 }}>
              <li>Your published bot flows answer Telegram users too. Limit a flow with <strong>Runs on</strong> when you publish it.</li>
              <li>Buttons and lists appear as tappable buttons under the message. There is no 24-hour window.</li>
              <li>Messages the bot doesn't handle land in the unified Inbox, where you can reply.</li>
              <li>Users can send <code style={code}>/stop</code> to opt out and <code style={code}>/start</code> to opt back in.</li>
              <li>Only private chats are answered; groups and channels are ignored.</li>
            </ul>
          </Card.Body>
        </Card>
      </div>
    </PageContainer>
  );
}

const stack16 = { display: 'flex', flexDirection: 'column', gap: 16 };
const stack = { display: 'flex', flexDirection: 'column', gap: 12 };
const row = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' };
const muted = { margin: 0, color: 'var(--text-secondary)', fontSize: 13, lineHeight: 1.6 };
const link = { color: 'var(--text-link)', fontWeight: 600, overflowWrap: 'anywhere' };
const kvList = { display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '6px 16px', margin: 0, fontSize: 13 };
const kvLabel = { color: 'var(--text-secondary)' };
const kvValue = { margin: 0, fontWeight: 600, color: 'var(--text-primary)', textAlign: 'right', overflowWrap: 'anywhere' };
const code = {
  background: 'var(--surface-sunken)', padding: '1px 6px', borderRadius: 4,
  fontSize: 12, fontFamily: 'var(--font-mono, monospace)', overflowWrap: 'anywhere',
};
