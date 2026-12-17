/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { memo, useEffect, useRef } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { Plus } from 'lucide-react';

import PostCard from './PostCard';
import SocialPlatformIcon from '../ui/SocialPlatformIcon';
import {
  HOUR_HEIGHT, SLOT_HEIGHT, SLOT_MINUTES, dateToWall, hourLabel, keyLabel, wallToDate, weekday,
} from './calendarUtils';

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const QUARTERS = [0, 15, 30, 45];
const EVENT_HEIGHT = 36;

const Slot = memo(function Slot({ dayKey, h, mi, past, onCreate, label }) {
  const { setNodeRef, isOver } = useDroppable({ id: `slot:${dayKey}:${h}:${mi}`, data: { dayKey, h, mi }, disabled: past });
  return (
    <div
      ref={setNodeRef}
      className={`cal-slot${past ? ' cal-slot--past' : ''}${isOver ? ' cal-slot--over' : ''}`}
      onClick={past ? undefined : () => onCreate(dayKey, h, mi)}
      title={past ? undefined : label}
      data-testid={`slot-${dayKey}-${h}-${mi}`}
    />
  );
});

/** Lay out overlapping posts side by side. */
function layout(items, tz) {
  const rows = items
    .filter((i) => i.kind !== 'note' && i.start)
    .map((i) => { const w = dateToWall(new Date(i.start), tz); return { item: i, min: w.h * 60 + w.mi }; })
    .sort((a, b) => a.min - b.min || a.item.id.localeCompare(b.item.id));
  const out = [];
  let cluster = [];
  let clusterEnd = -1;
  const flush = () => {
    const n = Math.min(cluster.length, 4);
    cluster.forEach((r, idx) => out.push({ ...r, lane: idx % n, lanes: n, hidden: idx >= 4 }));
    cluster = [];
  };
  rows.forEach((r) => {
    const top = (r.min / SLOT_MINUTES) * SLOT_HEIGHT;
    if (cluster.length && top >= clusterEnd) flush();
    cluster.push(r);
    clusterEnd = Math.max(clusterEnd, top + EVENT_HEIGHT);
  });
  flush();
  return out;
}

function DayColumn({ dayKey, tz, now, items, slots, onOpen, onAction, onCreate, isToday }) {
  const placed = layout(items, tz);
  const busy = placed.map((p) => p.min);
  const nowWall = dateToWall(now, tz);
  const dayLabel = keyLabel(dayKey, { weekday: 'long', day: 'numeric', month: 'long' });
  const free = (slots || []).filter((s) => s.day_of_week === weekday(dayKey)).filter((s) => {
    const min = s.hour * 60 + s.minute;
    return wallToDate(dayKey, s.hour, s.minute, tz) > now && !busy.some((b) => Math.abs(b - min) < 30);
  });
  return (
    <div className="cal-time__col">
      {HOURS.map((h) => (
        <div key={h} className="cal-time__hour">
          {QUARTERS.map((mi) => {
            const past = dayKey < nowWall.key
              || (dayKey === nowWall.key && h * 60 + mi + SLOT_MINUTES <= nowWall.h * 60 + nowWall.mi);
            return (
              <Slot key={mi} dayKey={dayKey} h={h} mi={mi} past={past} onCreate={onCreate}
                label={`New post, ${dayLabel} ${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`} />
            );
          })}
        </div>
      ))}
      <div className="cal-time__events">
        {free.map((s) => (
          <button key={`free-${s.id}`} type="button" className="cal-freeslot"
            style={{ top: ((s.hour * 60 + s.minute) / SLOT_MINUTES) * SLOT_HEIGHT }}
            onClick={() => onCreate(dayKey, s.hour, s.minute, s.platform)}
            aria-label={`Free ${s.platform} slot at ${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}, ${dayLabel}. Create a post`}>
            <SocialPlatformIcon platform={s.platform} size={11} />
            {String(s.hour).padStart(2, '0')}:{String(s.minute).padStart(2, '0')} free
          </button>
        ))}
        {placed.filter((p) => !p.hidden).map(({ item, min, lane, lanes }) => (
          <div key={item.id} className="cal-time__event" style={{
            top: (min / SLOT_MINUTES) * SLOT_HEIGHT,
            left: `calc(${(lane * 100) / lanes}% + 2px)`,
            width: `calc(${100 / lanes}% - 4px)`, right: 'auto',
          }}>
            <PostCard item={item} tz={tz} dragId={item.can_drag ? item.id : null} onOpen={onOpen} onAction={onAction} />
          </div>
        ))}
        {placed.some((p) => p.hidden) && (
          <span className="sr-only">{placed.filter((p) => p.hidden).length} more posts in the list view</span>
        )}
      </div>
      {isToday && (
        <div className="cal-time__now" style={{ top: ((nowWall.h * 60 + nowWall.mi) / 60) * HOUR_HEIGHT }} aria-hidden="true" />
      )}
    </div>
  );
}

/**
 * TimeGridView — Day (one column) or Week (seven columns) with hourly rows
 * and 15-minute drop slots. Dashed boxes are free posting-schedule slots.
 */
export default function TimeGridView({ days, tz, today, now, itemsByDay, slots, onOpen, onAction, onCreate, className = '' }) {
  const scrollRef = useRef(null);
  const cols = `52px repeat(${days.length}, minmax(0, 1fr))`;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const h = days.includes(today) ? Math.max(0, dateToWall(now, tz).h - 1) : 7;
    el.scrollTop = h * HOUR_HEIGHT;
  }, [days.join(','), tz]); // eslint-disable-line

  const notesByDay = days.map((d) => (itemsByDay[d] || []).filter((i) => i.kind === 'note'));
  const hasNotes = notesByDay.some((n) => n.length);
  return (
    <div className={`cal-time ${className}`} role="grid" aria-label={days.length === 1 ? 'Day' : 'Week'}>
      <div className="cal-time__head" style={{ gridTemplateColumns: cols }} role="row">
        <div aria-hidden="true" />
        {days.map((d) => (
          <div key={d} role="columnheader" className={`cal-time__dayhead${d === today ? ' cal-time__dayhead--today' : ''}`}>
            <span>{keyLabel(d, { weekday: 'short' })}</span>
            <strong aria-current={d === today ? 'date' : undefined}>{Number(d.slice(8))}</strong>
            {d >= today && (
              <button type="button" className="cal-iconbtn cal-iconbtn--ghost" aria-label={`New post on ${keyLabel(d)}`}
                onClick={() => onCreate(d, null, null)}><Plus size={13} /></button>
            )}
          </div>
        ))}
      </div>
      {hasNotes && (
        <div className="cal-allday" style={{ gridTemplateColumns: cols }}>
          <div className="cal-time__gutter" style={{ fontSize: 10, alignSelf: 'center' }}>Notes</div>
          {notesByDay.map((notes, i) => (
            <div key={days[i]}>{notes.map((n) => <div key={n.id} className="cal-note" title={n.text_preview}>📝 {n.title}</div>)}</div>
          ))}
        </div>
      )}
      <div className="cal-time__scroll" ref={scrollRef}>
        <div className="cal-time__body" style={{ gridTemplateColumns: cols }}>
          <div className="cal-time__gutter" aria-hidden="true">
            {HOURS.map((h) => <div key={h}>{h === 0 ? '' : hourLabel(h)}</div>)}
          </div>
          {days.map((d) => (
            <DayColumn key={d} dayKey={d} tz={tz} now={now} isToday={d === today}
              items={(itemsByDay[d] || []).filter((i) => i.kind !== 'note')}
              slots={slots} onOpen={onOpen} onAction={onAction} onCreate={onCreate} />
          ))}
        </div>
      </div>
    </div>
  );
}
