/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * Messaging overview — the Messaging module's home.
 *
 *   1. "Messaging today": WhatsApp and Telegram side by side (bot + AI agent
 *      conversations, leads, open handoffs) with "Connect …" for a channel
 *      that isn't set up.
 *   2. WhatsApp: account health, outbound volume, delivery/read rates and
 *      recent campaigns (campaigns are WhatsApp-only).
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid,
} from 'recharts';
import { Send, CheckCheck, Eye, MessageCircle, Settings, ArrowRight } from 'lucide-react';

import PageHeader from '../components/layout/PageHeader';
import PageContainer from '../components/layout/PageContainer';
import MessagingChannelsCard from '../components/dashboard/MessagingChannelsCard';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import Card from '../components/ui/Card';
import ChannelBadge from '../components/ui/ChannelBadge';
import EmptyState from '../components/ui/EmptyState';
import StatCard from '../components/ui/StatCard';
import { useWhatsAppDashboard, useWhatsAppAccount, useWhatsAppCampaigns } from '../hooks/useWhatsApp';
import { useAuth } from '../hooks/useAuth';
import { useCurrentClientId } from '../stores/appStore';

const QUALITY_BADGE = {
  GREEN:   { variant: 'success', label: 'Healthy' },
  YELLOW:  { variant: 'warning', label: 'Caution' },
  RED:     { variant: 'danger',  label: 'Flagged' },
  UNKNOWN: { variant: 'default', label: 'Unknown' },
};

const TIER_LABEL = {
  TIER_1K:        '1K / 24h',
  TIER_10K:       '10K / 24h',
  TIER_100K:      '100K / 24h',
  TIER_UNLIMITED: 'Unlimited',
};

const CAMPAIGN_STATUS = {
  draft: 'default', scheduled: 'info', running: 'success', completed: 'info',
  failed: 'danger', cancelled: 'default', paused: 'warning',
};

function basePath(role) {
  return (role === 'superadmin' || role === 'staff') ? '/admin' : '/dashboard';
}

export default function WhatsAppDashboard() {
  const { user } = useAuth();
  const clientId = useCurrentClientId() || user?.client_id;
  const { data, loading } = useWhatsAppDashboard();
  const { account } = useWhatsAppAccount();
  const { data: campaigns } = useWhatsAppCampaigns();

  const root = basePath(user?.role);

  const series = useMemo(() => (data?.time_series || []).map((d) => ({
    date:  d.date.slice(5),
    count: d.count,
  })), [data]);

  const quality = QUALITY_BADGE[account?.quality_rating || 'UNKNOWN'];
  const tier    = TIER_LABEL[account?.messaging_tier || 'TIER_1K'];

  return (
    <PageContainer>
      <PageHeader
        title="Messaging overview"
        subtitle="WhatsApp and Telegram at a glance"
        actions={(
          <>
            <Button as={Link} to={`${root}/messaging/telegram`} variant="secondary" icon={Send}>Telegram bot</Button>
            <Button as={Link} to={`${root}/messaging/account`} variant="secondary" icon={Settings}>WhatsApp account</Button>
          </>
        )}
      />

      <div style={{ display: 'grid', gap: 16 }}>
        <MessagingChannelsCard clientId={clientId} basePath={root} showOverviewLink={false} />

        {!account && !loading ? (
          <Card>
            <Card.Header title={<ChannelBadge channel="whatsapp" />} />
            <EmptyState
              compact
              icon={MessageCircle}
              title="Connect your WhatsApp Business account"
              description="Use Meta's WhatsApp Cloud API directly or any Cloud API compatible provider. You'll need its API key, your WABA ID and the phone number ID."
              action={<Button as={Link} to={`${root}/messaging/account`} icon={ArrowRight}>Set up WhatsApp</Button>}
            />
          </Card>
        ) : (
          <>
            <Card padding="sm">
              <div className="table-badges">
                <ChannelBadge channel="whatsapp" />
                <span className="table-muted">{account?.phone_number || account?.display_name || 'Cloud API integration'}</span>
                {account && <Badge variant={quality.variant} dot>Quality: {quality.label}</Badge>}
                {account && <Badge variant="info">Tier: {tier}</Badge>}
              </div>
            </Card>

            <div className="stat-strip stat-strip--wide">
              <StatCard label="Sent today"   value={data?.messages_today || 0}  icon={Send} />
              <StatCard label="Last 7 days"  value={data?.messages_week || 0}   icon={MessageCircle} />
              <StatCard label="Last 30 days" value={data?.messages_month || 0}  icon={Send} />
              <StatCard label="Active campaigns" value={data?.active_campaigns || 0} icon={Send} />
              <StatCard label="Delivery rate" value={`${Number(data?.delivery_rate || 0).toFixed(1)}%`} icon={CheckCheck} />
              <StatCard label="Read rate"     value={`${Number(data?.read_rate || 0).toFixed(1)}%`} icon={Eye} />
            </div>

            <Card>
              <Card.Header title="WhatsApp outbound messages — last 30 days" />
              <div style={{ height: 280 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={series}>
                    <CartesianGrid stroke="var(--surface-sunken)" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} />
                    <YAxis tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} allowDecimals={false} />
                    <Tooltip />
                    <Line type="monotone" dataKey="count" stroke="var(--channel-whatsapp)" strokeWidth={2.5}
                          dot={{ r: 3, fill: 'var(--channel-whatsapp)' }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card padding="none">
              <div className="messaging-section-head">
                <Card.Header
                  title="Recent campaigns"
                  subtitle="Broadcast campaigns use approved WhatsApp templates"
                  action={(
                    <span className="table-badges">
                      <Badge size="sm" variant="info">WhatsApp only</Badge>
                      <Button as={Link} to={`${root}/messaging/campaigns`} variant="ghost" size="sm" icon={ArrowRight}>View all</Button>
                    </span>
                  )}
                />
              </div>
              {(campaigns || []).length === 0 ? (
                <p className="table-muted analytics-empty">No campaigns yet. Create one from the Campaigns page.</p>
              ) : (
                <div className="data-grid-wrap">
                  <table className="data-grid">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Status</th>
                        <th className="data-grid__num">Total</th>
                        <th className="data-grid__num">Delivered</th>
                        <th className="data-grid__num">Read</th>
                        <th className="data-grid__num">Failed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {campaigns.slice(0, 8).map((c) => (
                        <tr key={c.id}>
                          <td>{c.name}</td>
                          <td><Badge size="sm" variant={CAMPAIGN_STATUS[c.status] || 'default'}>{c.status}</Badge></td>
                          <td className="data-grid__num">{c.total_count}</td>
                          <td className="data-grid__num">{c.delivered_count}</td>
                          <td className="data-grid__num">{c.read_count}</td>
                          <td className="data-grid__num">{c.failed_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </>
        )}
      </div>
    </PageContainer>
  );
}
