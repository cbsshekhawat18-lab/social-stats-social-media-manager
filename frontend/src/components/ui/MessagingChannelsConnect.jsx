/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * MessagingChannelsConnect — WhatsApp and Telegram cards with a
 * Connected / Not connected status and a Connect (or Manage) button.
 * Used on Settings → Accounts and in client onboarding.
 *
 * Props:
 *   basePath: '/admin' | '/dashboard' — where the messaging settings live
 *   clientId: optional workspace id (admins managing a client)
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Settings, Plus } from 'lucide-react';

import Badge from './Badge';
import Button from './Button';
import Card from './Card';
import ChannelBadge from './ChannelBadge';
import { telegramAPI, whatsappAPI } from '../../services/api';

const CHANNELS = [
  {
    key: 'whatsapp',
    path: '/messaging/account',
    blurb: 'Two-way chat, bot flows, the AI agent, broadcast campaigns and Click-to-WhatsApp ads.',
  },
  {
    key: 'telegram',
    path: '/messaging/telegram',
    blurb: 'Your bot flows and AI agent answer people who message your Telegram bot. Free; set up in a couple of minutes with @BotFather.',
  },
];

export default function MessagingChannelsConnect({ basePath = '/admin', clientId }) {
  const [status, setStatus] = useState({ whatsapp: null, telegram: null });   // null = loading

  useEffect(() => {
    let alive = true;
    const params = clientId ? { client_id: clientId } : undefined;
    whatsappAPI.account.list(params)
      .then((r) => {
        const list = r.data?.results || r.data || [];
        const acct = Array.isArray(list) ? list[0] : list;
        if (alive) setStatus((s) => ({ ...s, whatsapp: { connected: !!acct, detail: acct?.phone_number || acct?.display_name || '' } }));
      })
      .catch(() => alive && setStatus((s) => ({ ...s, whatsapp: { connected: false } })));
    telegramAPI.get(params)
      .then((r) => {
        const bot = r.data?.bot;
        if (alive) setStatus((s) => ({ ...s, telegram: { connected: !!r.data?.connected, detail: bot?.bot_username ? `@${bot.bot_username}` : '' } }));
      })
      .catch(() => alive && setStatus((s) => ({ ...s, telegram: { connected: false } })));
    return () => { alive = false; };
  }, [clientId]);

  return (
    <div className="channel-connect-grid">
      {CHANNELS.map((c) => {
        const st = status[c.key];
        let badge = <Badge size="sm">Checking…</Badge>;
        if (st) badge = st.connected ? <Badge size="sm" variant="success" dot>Connected</Badge> : <Badge size="sm" dot>Not connected</Badge>;
        return (
          <Card key={c.key} padding="md" className="channel-connect">
            <div className="channel-connect__head">
              <ChannelBadge channel={c.key} />
              {badge}
            </div>
            <p className="table-muted">{st?.connected && st.detail ? st.detail : c.blurb}</p>
            <div>
              {st?.connected ? (
                <Button as={Link} to={`${basePath}${c.path}`} variant="secondary" size="sm" icon={Settings}>Manage</Button>
              ) : (
                <Button as={Link} to={`${basePath}${c.path}`} size="sm" icon={Plus}>
                  Connect {c.key === 'telegram' ? 'Telegram' : 'WhatsApp'}
                </Button>
              )}
            </div>
          </Card>
        );
      })}
    </div>
  );
}
