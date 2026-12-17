/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * RunsOn — "Runs on [WhatsApp] [Telegram]" for a bot flow, plus the
 * flowChannels() helper it's built on.
 */
import ChannelBadge from '../ui/ChannelBadge';
import { selectedChannels } from './TriggerConfigModal';

/**
 * Channels a flow runs on. The API sends `channels`; otherwise it's worked out
 * the same way: `trigger_config.channels` (none = every channel), and
 * Click-to-WhatsApp ad flows only ever on WhatsApp.
 */
export function flowChannels(flow) {
  if (flow?.trigger_type === 'ctwa_ad') return ['whatsapp'];
  if (Array.isArray(flow?.channels) && flow.channels.length) return flow.channels;
  return selectedChannels(flow?.trigger_config);
}

export default function RunsOn({ flow }) {
  return (
    <div className="runs-on">
      <span className="table-muted">Runs on</span>
      {flowChannels(flow).map((c) => <ChannelBadge key={c} channel={c} size="sm" />)}
    </div>
  );
}
