/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { STATUS_META } from './calendarUtils';

/** Status with icon + text, so the colour is never the only signal. */
export default function StatusPill({ status, compact = false }) {
  const meta = STATUS_META[status];
  if (!meta) return null;
  const Icon = meta.icon;
  return (
    <span className="cal-status" style={{ color: meta.color, background: meta.bg }} title={meta.label}>
      <Icon size={11} aria-hidden="true" />
      {compact ? <span className="sr-only">{meta.label}</span> : meta.label}
    </span>
  );
}
