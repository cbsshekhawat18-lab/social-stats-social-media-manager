/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useDroppable } from '@dnd-kit/core';
import { Plus } from 'lucide-react';

import PostCard from './PostCard';
import { WEEKDAYS, addDays, keyLabel, viewRange } from './calendarUtils';

function DayCell({ dayKey, inMonth, isToday, past, items, notes, tz, onOpen, onAction, onCreate, onShowDay, gap, maxItems }) {
  const { setNodeRef, isOver } = useDroppable({ id: `day:${dayKey}`, data: { dayKey }, disabled: past });
  const shown = items.slice(0, maxItems);
  const more = items.length - shown.length;
  const label = keyLabel(dayKey, { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <div
      ref={setNodeRef}
      className={[
        'cal-daycell', !inMonth && 'cal-daycell--other', isToday && 'cal-daycell--today',
        past && 'cal-daycell--past', isOver && 'cal-daycell--over', gap && 'cal-daycell--gap',
      ].filter(Boolean).join(' ')}
      onClick={(e) => { if (!past && e.target === e.currentTarget) onCreate(dayKey); }}
      data-testid={`day-${dayKey}`}
      aria-label={`${label}, ${items.length} posts${gap ? ', nothing planned' : ''}`}
      role="gridcell"
    >
      <div className="cal-daycell__top" onClick={(e) => { if (!past && e.target === e.currentTarget) onCreate(dayKey); }}>
        <span className="cal-daycell__num" aria-current={isToday ? 'date' : undefined}>{Number(dayKey.slice(8))}</span>
        {!past && (
          <button type="button" className="cal-daycell__add" aria-label={`New post on ${label}`}
            onClick={() => onCreate(dayKey)}><Plus size={14} /></button>
        )}
      </div>
      {notes.map((n) => (
        <div key={n.id} className="cal-note" title={n.text_preview || n.title}>📝 {n.title}</div>
      ))}
      {shown.map((it) => (
        <PostCard key={it.id} item={it} tz={tz} dragId={it.can_drag ? it.id : null} onOpen={onOpen} onAction={onAction} />
      ))}
      {more > 0 && (
        <button type="button" className="cal-daycell__more" onClick={() => onShowDay(dayKey)}>+{more} more</button>
      )}
    </div>
  );
}

/** MonthView — 6 × 7 grid; drop a post on a day to move it there (time kept). */
export default function MonthView({ anchor, tz, today, itemsByDay, onOpen, onAction, onCreate, onShowDay, gapDays, maxItems = 3 }) {
  const { start } = viewRange('month', anchor);
  const month = anchor.slice(0, 7);
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  return (
    <div className="cal-month" role="grid" aria-label={keyLabel(anchor, { month: 'long', year: 'numeric' })}>
      <div className="cal-month__head" role="row">
        {WEEKDAYS.map((d) => <div key={d} role="columnheader">{d}</div>)}
      </div>
      <div className="cal-month__grid">
        {[0, 1, 2, 3, 4, 5].map((w) => (
          <div key={w} role="row" style={{ display: 'contents' }}>
            {days.slice(w * 7, w * 7 + 7).map((key) => {
              const all = itemsByDay[key] || [];
              return (
                <DayCell key={key} dayKey={key} inMonth={key.slice(0, 7) === month} isToday={key === today}
                  past={key < today} tz={tz} onOpen={onOpen} onAction={onAction} onCreate={onCreate} onShowDay={onShowDay}
                  items={all.filter((i) => i.kind !== 'note')} notes={all.filter((i) => i.kind === 'note')}
                  gap={gapDays?.has(key)} maxItems={maxItems} />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
