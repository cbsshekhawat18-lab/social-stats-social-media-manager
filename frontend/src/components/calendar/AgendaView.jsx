/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useMemo, useState } from 'react';
import { CalendarClock, Copy, Tag, Trash2 } from 'lucide-react';

import Button from '../ui/Button';
import PostCard from './PostCard';
import { fmtTime, keyLabel, sourceKey } from './calendarUtils';

/**
 * AgendaView — the List view: day by day, with bulk actions on the ticked
 * posts (shift by N days, duplicate, delete, change tag). Rows use
 * `content-visibility: auto`, so long months stay fast to render.
 */
export default function AgendaView({ itemsByDay, tz, today, onOpen, onAction, onBulk, busy = false }) {
  const [selected, setSelected] = useState({});
  const [shift, setShift] = useState(1);
  const [tag, setTag] = useState('');

  const days = useMemo(() => Object.keys(itemsByDay).sort(), [itemsByDay]);
  const selectable = (i) => i.kind === 'post' && i.can_edit;
  const chosen = Object.values(selected);
  const toggle = (item) => setSelected((prev) => {
    const k = sourceKey(item);
    const next = { ...prev };
    if (next[k]) delete next[k]; else next[k] = item;
    return next;
  });
  const run = async (action, arg) => {
    const ok = await onBulk(action, chosen, arg);
    if (ok !== false) setSelected({});
  };

  return (
    <div className="cal-agenda">
      {chosen.length > 0 && (
        <div className="cal-bulkbar" role="region" aria-label="Bulk actions">
          <strong style={{ fontSize: 13 }}>{chosen.length} selected</strong>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
            Shift by
            <input type="number" value={shift} onChange={(e) => setShift(e.target.value)} min={-60} max={60}
              aria-label="Days to shift by" className="cal-date-input" style={{ width: 64 }} />
            days
          </label>
          <Button size="sm" variant="secondary" icon={CalendarClock} disabled={busy || !Number(shift)}
            onClick={() => run('shift', Number(shift))}>Shift</Button>
          <Button size="sm" variant="secondary" icon={Copy} disabled={busy} onClick={() => run('duplicate')}>Duplicate</Button>
          <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
            <input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Tag" aria-label="New tag"
              className="cal-date-input" style={{ width: 110 }} />
            <Button size="sm" variant="secondary" icon={Tag} disabled={busy || !tag.trim()}
              onClick={() => run('tag', tag.trim())}>Set tag</Button>
          </span>
          <Button size="sm" variant="danger" icon={Trash2} disabled={busy} onClick={() => run('delete')}>Delete</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected({})}>Clear</Button>
        </div>
      )}
      {days.map((day) => {
        const items = itemsByDay[day];
        return (
          <section key={day} className="cal-agenda__day" aria-label={keyLabel(day)}>
            <div className="cal-agenda__dayhead">
              <strong style={{ fontSize: 14, color: day === today ? 'var(--brand-primary-hover)' : 'var(--text-primary)' }}>
                {keyLabel(day, { weekday: 'long', day: 'numeric', month: 'long' })}
              </strong>
              <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>{items.length} item{items.length === 1 ? '' : 's'}</span>
            </div>
            {items.map((it) => (
              it.kind === 'note' ? (
                <div key={it.id} className="cal-agenda__row">
                  <span className="cal-agenda__time">Note</span>
                  <div className="cal-agenda__main"><div className="cal-note" style={{ whiteSpace: 'normal' }}>📝 {it.title}{it.text_preview ? ` — ${it.text_preview}` : ''}</div></div>
                </div>
              ) : (
                <div key={it.id} className="cal-agenda__row">
                  {selectable(it) ? (
                    <input type="checkbox" checked={!!selected[sourceKey(it)]} onChange={() => toggle(it)}
                      aria-label={`Select ${it.text_preview || it.title || 'post'}`} />
                  ) : <span style={{ width: 13 }} aria-hidden="true" />}
                  <span className="cal-agenda__time">{it.start ? fmtTime(it.start, tz) : ''}</span>
                  <div className="cal-agenda__main">
                    <PostCard item={it} tz={tz} variant="roomy" onOpen={onOpen} onAction={onAction} />
                    {it.tags?.length > 0 && (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
                        {it.tags.map((t) => <span key={t} className="cal-status" style={{ background: 'var(--surface-sunken)', color: 'var(--text-secondary)' }}>{t}</span>)}
                      </div>
                    )}
                  </div>
                </div>
              )
            ))}
          </section>
        );
      })}
    </div>
  );
}
