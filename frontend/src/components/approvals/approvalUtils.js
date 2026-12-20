/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { AlertTriangle, CheckCircle2, CircleDashed, Clock, MessageSquareWarning, XCircle } from 'lucide-react';

/** Approval states from the API (post_audit.approval_state). */
export const APPROVAL_META = {
  approved:          { label: 'Approved',            short: 'Approved',          icon: CheckCircle2,         tone: 'success' },
  approved_outdated: { label: 'Edited after approval', short: 'Needs re-approval', icon: AlertTriangle,        tone: 'warning' },
  changes_requested: { label: 'Changes requested',   short: 'Changes requested', icon: MessageSquareWarning, tone: 'warning' },
  pending:           { label: 'Waiting for approval', short: 'Waiting',          icon: Clock,                tone: 'info' },
  not_approved:      { label: 'Not approved yet',    short: 'Not approved',      icon: CircleDashed,         tone: 'info' },
  rejected:          { label: 'Rejected',            short: 'Rejected',          icon: XCircle,              tone: 'danger' },
};

/** Approval states worth a badge on a calendar card. */
export const CARD_BADGE_STATES = ['approved_outdated', 'changes_requested'];

export const CHANNEL_TEXT = { team: 'in the app', share_link: 'via share link', agency: 'via agency request', system: '' };

export const PLATFORM_STATE = {
  live:        { label: 'Live',         tone: 'success' },
  failed:      { label: 'Failed',       tone: 'danger' },
  publishing:  { label: 'Publishing',   tone: 'info' },
  waiting:     { label: 'Waiting',      tone: 'info' },
  skipped:     { label: 'Skipped',      tone: 'warning' },
  not_started: { label: 'Not sent yet', tone: 'neutral' },
};

export function toneColor(tone) {
  return { success: 'var(--success)', warning: 'var(--warning)', danger: 'var(--danger)', info: 'var(--info)' }[tone]
    || 'var(--text-tertiary)';
}

export function toneBg(tone) {
  return { success: 'var(--success-bg)', warning: 'var(--warning-bg)', danger: 'var(--danger-bg)', info: 'var(--info-bg)' }[tone]
    || 'var(--surface-sunken)';
}

export function fmtWhen(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  } catch {
    return iso;
  }
}

/**
 * Word-level diff of two texts. Returns [{ type: 'same'|'added'|'removed', text }].
 * Plain LCS; very long texts fall back to a whole-block replace.
 */
export function diffWords(before = '', after = '') {
  // Words, spaces and punctuation are separate tokens, so "mug" → "mug," shows only the comma as added.
  const tokens = (t) => String(t).split(/(\s+|[.,!?;:…"“”()])/).filter((x) => x !== '');
  const a = tokens(before);
  const b = tokens(after);
  if (a.length * b.length > 1_000_000) {
    return [{ type: 'removed', text: before }, { type: 'added', text: after }].filter((p) => p.text);
  }
  const rows = a.length + 1;
  const cols = b.length + 1;
  const lcs = new Uint32Array(rows * cols);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i * cols + j] = a[i] === b[j] ? lcs[(i + 1) * cols + j + 1] + 1
        : Math.max(lcs[(i + 1) * cols + j], lcs[i * cols + j + 1]);
    }
  }
  const out = [];
  const push = (type, text) => {
    const last = out[out.length - 1];
    if (last && last.type === type) last.text += text; else out.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { push('same', a[i]); i += 1; j += 1; }
    else if (lcs[(i + 1) * cols + j] >= lcs[i * cols + j + 1]) { push('removed', a[i]); i += 1; }
    else { push('added', b[j]); j += 1; }
  }
  while (i < a.length) { push('removed', a[i]); i += 1; }
  while (j < b.length) { push('added', b[j]); j += 1; }
  return out;
}

/** The text a revision shows on one platform (override first). */
export function revisionText(rev, platform) {
  if (!rev) return '';
  const override = platform && rev.platform_overrides?.[platform]?.content;
  return override || rev.content || '';
}

/** Save a Blob response as a download. */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
