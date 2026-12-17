/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * ChannelBadge — which messaging channel something belongs to.
 *
 *   <ChannelBadge channel="telegram" />                 icon + "Telegram"
 *   <ChannelBadge channel="whatsapp" showLabel={false} size="sm" />   icon only
 *
 * Props:
 *   channel:   'whatsapp' | 'telegram' (anything else is treated as WhatsApp,
 *              the original channel, so old rows without a channel still render)
 *   size:      'sm' | 'md'   (default 'md')
 *   showLabel: show the channel name next to the icon (default true). Without
 *              it the badge still has an accessible name.
 *
 * Also exported:
 *   contactDisplayName(contact) — a name for any contact-ish object (a contact,
 *     a bot conversation, a lead, an inbox thread). Order: name → @username →
 *     phone (WhatsApp) / "Telegram user". Never shows the internal "tg:<id>".
 *   channelLabel(channel), normalizeChannel(channel), CHANNELS
 *   WhatsAppOnlyBadge — for features Telegram doesn't have (campaigns,
 *     templates, lists, Click-to-WhatsApp ads)
 */
import Badge from './Badge';
import SocialPlatformIcon from './SocialPlatformIcon';

export const CHANNELS = {
  whatsapp: { label: 'WhatsApp' },
  telegram: { label: 'Telegram' },
};

/** Options for a "Channel" filter <Select>: '' means every channel. */
export const CHANNEL_FILTER_OPTIONS = [
  { value: '', label: 'All channels' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'telegram', label: 'Telegram' },
];

export function normalizeChannel(channel) {
  return channel === 'telegram' ? 'telegram' : 'whatsapp';
}

export function channelLabel(channel) {
  return CHANNELS[normalizeChannel(channel)].label;
}

const isInternalId = (v) => typeof v === 'string' && v.trim().toLowerCase().startsWith('tg:');
const clean = (v) => (typeof v === 'string' ? v.trim() : '');

export function contactDisplayName(contact) {
  if (!contact) return 'Unknown contact';
  // The server's safe display name wins when present.
  const server = clean(contact.contact_display) || clean(contact.display_name);
  if (server && !isInternalId(server)) return server;

  const name = clean(contact.name) || clean(contact.contact_name);
  if (name && !isInternalId(name)) return name;

  const username = clean(contact.username) || clean(contact.contact_username);
  if (username) return username.startsWith('@') ? username : `@${username}`;

  const channel = contact.channel || contact.contact_channel || contact.source_channel || contact.platform;
  const phone = clean(contact.phone) || clean(contact.contact_phone);
  if (channel === 'telegram' || isInternalId(phone)) return 'Telegram user';
  return phone || 'Unknown contact';
}

export default function ChannelBadge({ channel, size = 'md', showLabel = true, style }) {
  const key = normalizeChannel(channel);
  const label = CHANNELS[key].label;
  const iconSize = size === 'sm' ? 12 : 14;
  return (
    <span
      className={`channel-badge channel-badge--${key} channel-badge--${size}${showLabel ? '' : ' channel-badge--icon'}`}
      title={showLabel ? undefined : label}
      aria-label={showLabel ? undefined : label}
      role={showLabel ? undefined : 'img'}
      style={style}
    >
      <span aria-hidden="true" className="channel-badge__icon">
        <SocialPlatformIcon platform={key} size={iconSize} title={false} />
      </span>
      {showLabel && <span>{label}</span>}
    </span>
  );
}

/** "WhatsApp only" — marks features Telegram doesn't have (broadcast
 *  campaigns, Meta templates, contact lists, Click-to-WhatsApp ads). */
export function WhatsAppOnlyBadge({ reason = 'Telegram bots can only reply to people who message them first, so this feature is WhatsApp-only.' }) {
  return (
    <span title={reason}>
      <Badge size="sm" variant="info">
        <SocialPlatformIcon platform="whatsapp" size={10} title={false} /> WhatsApp only
      </Badge>
    </span>
  );
}
