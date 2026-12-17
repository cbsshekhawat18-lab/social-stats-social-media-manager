/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * MessagingChannelsCard — today's bot / AI agent activity, WhatsApp and
 * Telegram side by side, with a "Connect" call-to-action for a channel that
 * isn't set up yet.
 *
 * Props:
 *   byChannel: the `messaging.by_channel` block of /api/dashboard/today/
 *              (pass it when the parent already has that payload), or
 *   clientId:  fetch it here instead (`?briefing=skip`, so no AI call).
 *   basePath:  '/admin' | '/dashboard' — where the messaging pages live.
 *   showOverviewLink: link to the Messaging overview (default true; off on that page).
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessagesSquare, Plus } from 'lucide-react';

import Button from '../ui/Button';
import Card from '../ui/Card';
import ChannelBadge from '../ui/ChannelBadge';
import api from '../../services/api';

const METRICS = [
  ['conversations_today', 'Conversations today'],
  ['leads_today', 'Leads today'],
  ['handoffs_waiting', 'Waiting for a person'],
];

const CONNECT = {
  whatsapp: { path: '/messaging/account', label: 'Connect WhatsApp', blurb: 'Answer WhatsApp messages with your bot flows and the AI agent.' },
  telegram: { path: '/messaging/telegram', label: 'Connect Telegram', blurb: 'Create a bot with @BotFather and paste its token — your flows and AI agent answer there too.' },
};

export default function MessagingChannelsCard({ byChannel: given, clientId, basePath = '/admin', showOverviewLink = true }) {
  const [fetched, setFetched] = useState(null);

  useEffect(() => {
    if (given || !clientId) return undefined;
    let alive = true;
    api.get('/dashboard/today/', { params: { client_id: clientId, briefing: 'skip' } })
      .then((r) => { if (alive) setFetched(r.data?.messaging?.by_channel || null); })
      .catch(() => {});
    return () => { alive = false; };
  }, [given, clientId]);

  const byChannel = given || fetched;
  if (!byChannel) return null;

  return (
    <Card padding="md" className="messaging-card">
      <Card.Header
        title={<span className="table-badges"><MessagesSquare size={15} aria-hidden="true" /> Messaging today</span>}
        subtitle="Bot flows and the AI agent, per channel"
        action={showOverviewLink && <Button as={Link} to={`${basePath}/messaging`} variant="ghost" size="sm">Messaging overview</Button>}
      />
      <div className="messaging-card__grid">
        {['whatsapp', 'telegram'].map((c) => {
          const row = byChannel[c] || {};
          return (
            <section key={c} className="messaging-card__channel" aria-label={c === 'telegram' ? 'Telegram' : 'WhatsApp'}>
              <ChannelBadge channel={c} />
              {row.connected ? (
                <dl className="messaging-card__stats">
                  {METRICS.map(([k, label]) => (
                    <div key={k}>
                      <dt>{label}</dt>
                      <dd>{(row[k] ?? 0).toLocaleString()}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <div className="messaging-card__connect">
                  <p className="table-muted">{CONNECT[c].blurb}</p>
                  <Button as={Link} to={`${basePath}${CONNECT[c].path}`} size="sm" icon={Plus}>{CONNECT[c].label}</Button>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </Card>
  );
}
