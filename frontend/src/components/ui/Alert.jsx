/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

/**
 * Alert — inline status message (form errors, test results, warnings).
 *
 * Props:
 *   variant: 'info' | 'success' | 'warning' | 'danger'   (default 'info')
 *   title:   optional bold first line
 *   children: the message (newlines are kept)
 *   onClose: optional — shows a "Dismiss" ✕ button
 *
 * 'danger' and 'warning' are announced to screen readers (role="alert");
 * 'info' and 'success' politely (role="status").
 */
const VARIANTS = {
  info:    { icon: Info,          bg: 'var(--info-bg)',    color: 'var(--info)' },
  success: { icon: CheckCircle2,  bg: 'var(--success-bg)', color: 'var(--success)' },
  warning: { icon: AlertTriangle, bg: 'var(--warning-bg)', color: 'var(--warning)' },
  danger:  { icon: AlertCircle,   bg: 'var(--danger-bg)',  color: 'var(--danger)' },
};

export default function Alert({ variant = 'info', title, children, style, onClose, ...rest }) {
  const v = VARIANTS[variant] || VARIANTS.info;
  const Icon = v.icon;
  const urgent = variant === 'danger' || variant === 'warning';
  return (
    <div
      role={urgent ? 'alert' : 'status'}
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 8,
        padding: '10px 12px',
        borderRadius: 'var(--radius-md)',
        background: v.bg,
        color: v.color,
        border: '1px solid color-mix(in srgb, currentColor 25%, transparent)',
        fontSize: 13, lineHeight: 1.45,
        ...style,
      }}
      {...rest}
    >
      <Icon size={16} aria-hidden style={{ flexShrink: 0, marginTop: 1 }} />
      <div style={{ minWidth: 0, flex: 1, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
        {title && <div style={{ fontWeight: 600, marginBottom: children ? 2 : 0 }}>{title}</div>}
        {children}
      </div>
      {onClose && (
        <button type="button" className="alert-dismiss" onClick={onClose} aria-label="Dismiss">
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
