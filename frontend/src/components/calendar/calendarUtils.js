/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * Calendar helpers.
 *
 * The calendar is drawn in the WORKSPACE time zone, not the browser's, so a
 * post at 10:00 Asia/Kolkata sits in the 10:00 row for everyone. Days are
 * handled as plain "YYYY-MM-DD" keys; `wallToDate` / `dateToWall` convert
 * between those wall-clock values and real instants.
 */
import {
  CheckCircle2, Clock, FileText, Hourglass, Loader2, XCircle,
} from 'lucide-react';

// ── Status vocabulary (same keys as the backend feed) ──────────────────────
// Colour is never the only signal: every status has an icon and a label.
export const STATUS_META = {
  draft:          { label: 'Draft',          icon: FileText,     color: 'var(--text-tertiary)', bg: 'var(--surface-sunken)' },
  needs_approval: { label: 'Needs approval', icon: Hourglass,    color: 'var(--warning)',       bg: 'var(--warning-bg)' },
  scheduled:      { label: 'Scheduled',      icon: Clock,        color: 'var(--info)',          bg: 'var(--info-bg)' },
  publishing:     { label: 'Publishing',     icon: Loader2,      color: 'var(--module-ai)',     bg: 'var(--brand-primary-soft)' },
  published:      { label: 'Published',      icon: CheckCircle2, color: 'var(--success)',       bg: 'var(--success-bg)' },
  failed:         { label: 'Failed',         icon: XCircle,      color: 'var(--danger)',        bg: 'var(--danger-bg)' },
};
export const STATUS_KEYS = Object.keys(STATUS_META);

export const VIEWS = ['day', 'week', 'month', 'list', 'stats'];
export const VIEW_LABELS = { day: 'Day', week: 'Week', month: 'Month', list: 'List', stats: 'Stats' };
export const SLOT_MINUTES = 15;
export const HOUR_HEIGHT = 48;               // px per hour row in Day / Week
export const SLOT_HEIGHT = HOUR_HEIGHT / (60 / SLOT_MINUTES);
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// ── Remembered view (per user, per browser) ────────────────────────────────
const viewKey = (userId) => `ss.calendar.view.${userId || 'anon'}`;
export function loadView(userId, fallback) {
  try {
    const v = window.localStorage.getItem(viewKey(userId));
    return VIEWS.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
export function saveView(userId, view) {
  try { window.localStorage.setItem(viewKey(userId), view); } catch { /* private mode */ }
}
const hiddenKey = (userId) => `ss.calendar.hidden.${userId || 'anon'}`;
export function loadHiddenChannels(userId) {
  try {
    const v = JSON.parse(window.localStorage.getItem(hiddenKey(userId)) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
export function saveHiddenChannels(userId, keys) {
  try { window.localStorage.setItem(hiddenKey(userId), JSON.stringify(keys)); } catch { /* ignore */ }
}

// ── Time zones ─────────────────────────────────────────────────────────────
const dtfCache = new Map();
function dtf(tz) {
  if (!dtfCache.has(tz)) {
    let f;
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
      });
    } catch {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
      });
    }
    dtfCache.set(tz, f);
  }
  return dtfCache.get(tz);
}

/** Wall-clock parts of an instant in `tz`. */
export function dateToWall(date, tz) {
  const parts = {};
  dtf(tz).formatToParts(date instanceof Date ? date : new Date(date)).forEach((p) => { parts[p.type] = p.value; });
  const y = +parts.year; const m = +parts.month; const d = +parts.day;
  const h = +parts.hour % 24; const mi = +parts.minute;
  return { y, m, d, h, mi, s: +parts.second, key: toKey(y, m, d) };
}

function offsetMs(date, tz) {
  const w = dateToWall(date, tz);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - Math.floor(date.getTime() / 1000) * 1000;
}

/** Instant for a wall-clock time in `tz` (handles DST shifts). */
export function wallToDate(key, h = 0, mi = 0, tz = 'UTC') {
  const [y, m, d] = key.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let ts = guess - offsetMs(new Date(guess), tz);
  const second = guess - offsetMs(new Date(ts), tz);
  if (second !== ts) ts = second;
  return new Date(ts);
}

// ── Day keys ───────────────────────────────────────────────────────────────
export function toKey(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
function keyToUTC(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
export function addDays(key, n) {
  const dt = keyToUTC(key);
  dt.setUTCDate(dt.getUTCDate() + n);
  return toKey(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}
export function addMonthsKey(key, n) {
  const [y, m] = key.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  return toKey(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1);
}
/** 0 = Monday … 6 = Sunday (same as PostingSchedule). */
export function weekday(key) {
  return (keyToUTC(key).getUTCDay() + 6) % 7;
}
export function startOfWeek(key) { return addDays(key, -weekday(key)); }
export function startOfMonth(key) { return `${key.slice(0, 7)}-01`; }
export function endOfMonth(key) { return addDays(addMonthsKey(key, 1), -1); }
export function todayKey(tz) { return dateToWall(new Date(), tz).key; }
export function daysBetween(a, b) { return Math.round((keyToUTC(b) - keyToUTC(a)) / 86400000); }

/** Inclusive [start, end] day keys a view shows around `anchor`. */
export function viewRange(view, anchor) {
  switch (view) {
    case 'day':   return { start: anchor, end: anchor };
    case 'week':  { const s = startOfWeek(anchor); return { start: s, end: addDays(s, 6) }; }
    case 'month': { const s = startOfWeek(startOfMonth(anchor)); return { start: s, end: addDays(s, 41) }; }
    default:      return { start: startOfMonth(anchor), end: endOfMonth(anchor) };
  }
}
export function shiftAnchor(view, anchor, dir) {
  if (view === 'day') return addDays(anchor, dir);
  if (view === 'week') return addDays(anchor, 7 * dir);
  return addMonthsKey(anchor, dir);
}

// ── Formatting ─────────────────────────────────────────────────────────────
const fmtCache = new Map();
export function fmt(date, tz, opts) {
  const k = `${tz}|${JSON.stringify(opts)}`;
  if (!fmtCache.has(k)) {
    try {
      fmtCache.set(k, new Intl.DateTimeFormat(undefined, { timeZone: tz, ...opts }));
    } catch {
      fmtCache.set(k, new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...opts }));
    }
  }
  return fmtCache.get(k).format(date instanceof Date ? date : new Date(date));
}
export const fmtTime = (iso, tz) => fmt(iso, tz, { hour: 'numeric', minute: '2-digit' });
export const fmtDayTime = (iso, tz) => fmt(iso, tz, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export function keyLabel(key, opts = { weekday: 'long', day: 'numeric', month: 'long' }) {
  return fmt(keyToUTC(key), 'UTC', opts);
}
export function hourLabel(h) {
  return fmt(Date.UTC(2026, 0, 5, h), 'UTC', { hour: 'numeric' });
}
export function titleFor(view, anchor) {
  const { start, end } = viewRange(view, anchor);
  if (view === 'day') return keyLabel(anchor, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (view === 'week') {
    const sameMonth = start.slice(0, 7) === end.slice(0, 7);
    return `${keyLabel(start, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' })} – ${keyLabel(end, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  }
  return keyLabel(anchor, { month: 'long', year: 'numeric' });
}

/** "2026-12-17T10:30" for <input type="datetime-local"> in `tz`. */
export function toLocalInput(iso, tz) {
  if (!iso) return '';
  const w = dateToWall(new Date(iso), tz);
  return `${w.key}T${String(w.h).padStart(2, '0')}:${String(w.mi).padStart(2, '0')}`;
}
export function fromLocalInput(value, tz) {
  if (!value) return null;
  const [key, time = '00:00'] = value.split('T');
  const [h, mi] = time.split(':').map(Number);
  return wallToDate(key, h, mi, tz);
}

// ── Items ──────────────────────────────────────────────────────────────────
/** Group items by the wall-clock day of `start` in tz. */
export function groupByDay(items, tz) {
  const out = {};
  items.forEach((it) => {
    const key = it.kind === 'note' ? it.date : (it.start ? dateToWall(new Date(it.start), tz).key : null);
    if (!key) return;
    (out[key] = out[key] || []).push(it);
  });
  return out;
}
export const sourceKey = (item) => `${item.source?.type}:${item.source?.id}`;
export function isPast(date) { return date.getTime() <= Date.now(); }
export function apiError(err, fallback = 'Something went wrong. Please try again.') {
  const d = err?.response?.data;
  if (!d) return fallback;
  if (typeof d === 'string') return fallback;
  return d.detail || d.error || (typeof d === 'object' ? Object.values(d).flat().join(' ') : '') || fallback;
}
