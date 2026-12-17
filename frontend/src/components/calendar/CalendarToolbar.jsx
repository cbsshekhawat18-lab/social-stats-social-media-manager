/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { ChevronLeft, ChevronRight, Globe2 } from 'lucide-react';

import Button from '../ui/Button';
import Tooltip from '../ui/Tooltip';
import { VIEW_LABELS } from './calendarUtils';

/**
 * CalendarToolbar — Today / previous / next, a date picker, the view switch
 * and the workspace time zone. Extra buttons go in `children`.
 *
 * Keyboard shortcuts (handled by the page): t today, d w m l views, ← → move.
 */
export default function CalendarToolbar({
  view, views = ['day', 'week', 'month', 'list', 'stats'], onView, title, anchor, onPickDate,
  onToday, onPrev, onNext, timezone, children,
}) {
  const unit = view === 'day' ? 'day' : view === 'week' ? 'week' : 'month';
  return (
    <div className="cal-toolbar" role="toolbar" aria-label="Calendar navigation">
      <div className="cal-toolbar__nav">
        <Tooltip content="Today (t)"><Button variant="secondary" size="sm" onClick={onToday}>Today</Button></Tooltip>
        <Tooltip content={`Previous ${unit} (←)`}>
          <button type="button" className="cal-iconbtn" onClick={onPrev} aria-label={`Previous ${unit}`}><ChevronLeft size={16} /></button>
        </Tooltip>
        <Tooltip content={`Next ${unit} (→)`}>
          <button type="button" className="cal-iconbtn" onClick={onNext} aria-label={`Next ${unit}`}><ChevronRight size={16} /></button>
        </Tooltip>
        <h2 className="cal-toolbar__title" aria-live="polite">{title}</h2>
        <input type="date" className="cal-date-input" value={anchor} aria-label="Go to date"
          onChange={(e) => e.target.value && onPickDate(e.target.value)} />
        {timezone && (
          <span className="cal-tz" title="Times are shown in the workspace time zone">
            <Globe2 size={12} aria-hidden="true" />{timezone}
          </span>
        )}
      </div>
      <span className="cal-toolbar__spacer" />
      <div className="cal-toolbar__right">
        {children}
        <div className="cal-viewswitch" role="group" aria-label="Calendar view">
          {views.map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => onView(v)}
              title={v === 'stats' ? 'Stats' : `${VIEW_LABELS[v]} (${v[0]})`}>
              {VIEW_LABELS[v]}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
