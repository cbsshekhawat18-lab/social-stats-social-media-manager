/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useEffect, useRef } from 'react';
import { useDraggable } from '@dnd-kit/core';
import {
  BarChart2, Copy, Eye, MessageSquare, MoreHorizontal, PenSquare, Repeat, RotateCcw, Sparkles, Trash2,
} from 'lucide-react';

import ChannelAvatar from './ChannelAvatar';
import StatusPill from './StatusPill';
import { STATUS_META, fmtTime } from './calendarUtils';
import { APPROVAL_META, CARD_BADGE_STATES } from '../approvals/approvalUtils';

const ACTIONS = [
  { key: 'preview',   label: 'Preview',        icon: Eye },
  { key: 'duplicate', label: 'Duplicate',      icon: Copy },
  { key: 'stats',     label: 'Statistics',     icon: BarChart2 },
  { key: 'edit',      label: 'Open in editor', icon: PenSquare },
  { key: 'delete',    label: 'Delete',         icon: Trash2 },
];

export function cardLabel(item, tz) {
  const status = STATUS_META[item.status]?.label || '';
  const when = item.start ? fmtTime(item.start, tz) : '';
  const approval = CARD_BADGE_STATES.includes(item.approval_state) ? APPROVAL_META[item.approval_state].label : '';
  return [status, approval, item.platform_label, when, item.text_preview || item.title].filter(Boolean).join(', ');
}

/**
 * PostCard — one post on the calendar.
 *
 * Click / Enter opens the post. Space picks it up for keyboard drag and drop
 * (arrow keys move, Space drops, Escape cancels). Hover or focus shows the
 * quick actions; on touch screens they are always visible and a long press
 * opens the action sheet.
 */
export default function PostCard({ item, tz, variant = 'compact', onOpen, onAction, dragId, showActions = true }) {
  const draggable = !!item.can_drag && !!dragId;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId || `static:${item.id}`,
    data: { item },
    disabled: !draggable,
  });
  const press = useRef(null);
  useEffect(() => { if (isDragging) clearTimeout(press.current); }, [isDragging]);
  useEffect(() => () => clearTimeout(press.current), []);
  const meta = STATUS_META[item.status] || STATUS_META.draft;
  const roomy = variant === 'roomy';

  const startPress = () => {
    clearTimeout(press.current);
    press.current = setTimeout(() => onAction?.('menu', item), 600);
  };
  const endPress = () => clearTimeout(press.current);

  const visible = ACTIONS.filter((a) => (a.key !== 'stats' || item.status === 'published')
    && (a.key !== 'delete' || item.can_edit) && (a.key !== 'duplicate' || item.kind !== 'occurrence'));

  return (
    <div
      ref={setNodeRef}
      className={`cal-card${roomy ? ' cal-card--roomy' : ''}${isDragging ? ' cal-card--dragging' : ''}${item.kind === 'occurrence' ? ' cal-card--occurrence' : ''}`}
      style={{ '--cal-status-color': meta.color }}
      {...(draggable ? attributes : {})}
      {...(draggable ? listeners : {})}
      role="button"
      tabIndex={0}
      aria-label={cardLabel(item, tz)} title={cardLabel(item, tz)}
      aria-roledescription={draggable ? 'draggable post' : 'post'}
      onClick={() => onOpen?.(item)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); onOpen?.(item); return; }
        listeners?.onKeyDown?.(e);
      }}
      onTouchStart={(e) => { startPress(); if (draggable) listeners?.onTouchStart?.(e); }}
      onTouchEnd={endPress}
      onTouchMove={endPress}
      onContextMenu={(e) => { if (onAction) { e.preventDefault(); onAction('menu', item); } }}
      data-testid={`post-card-${item.id}`}
    >
      <ChannelAvatar name={item.account?.name || item.platform_label} src={item.account?.avatar}
        platform={item.platform} size={roomy ? 28 : 20} />
      <div className="cal-card__body">
        <div className="cal-card__meta">
          {item.start && <span className="cal-card__time">{fmtTime(item.start, tz)}</span>}
          <StatusPill status={item.status} compact={!roomy} />
          {CARD_BADGE_STATES.includes(item.approval_state) && (() => {
            const meta = APPROVAL_META[item.approval_state];
            const Icon = meta.icon;
            return (
              <span className="cal-card__badge cal-card__badge--warn" title={meta.label}
                data-testid={`approval-badge-${item.id}`}>
                <Icon size={11} aria-hidden="true" />{roomy && meta.short}
              </span>
            );
          })()}
          {item.is_recurring && <Repeat size={11} aria-label="Repeats" />}
          {item.ai_assisted && <Sparkles size={11} aria-label="AI-assisted" style={{ color: 'var(--module-ai)' }} />}
          {item.comment_count > 0 && (
            <span className="cal-card__badge" aria-label={`${item.comment_count} comments`}>
              <MessageSquare size={10} aria-hidden="true" />{item.comment_count}
            </span>
          )}
        </div>
        <div className="cal-card__text">{item.text_preview || item.title || 'No text yet'}</div>
        {roomy && item.status === 'failed' && item.error && (
          <div style={{ color: 'var(--danger)', fontSize: 11 }}>{item.error}</div>
        )}
      </div>
      {roomy && item.thumbnail && <img className="cal-card__thumb" src={item.thumbnail} alt="" loading="lazy" />}
      {showActions && onAction && (
        <div className="cal-card__actions" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}>
          {roomy ? (
            <>
              {item.can_retry && (
                <button type="button" className="cal-iconbtn cal-iconbtn--ghost" aria-label="Retry publishing"
                  title="Retry" onClick={() => onAction('retry', item)}><RotateCcw size={13} /></button>
              )}
              {visible.map(({ key, label, icon: Icon }) => (
                <button key={key} type="button" className="cal-iconbtn cal-iconbtn--ghost" aria-label={label} title={label}
                  onClick={() => onAction(key, item)}><Icon size={13} /></button>
              ))}
            </>
          ) : (
            <button type="button" className="cal-iconbtn cal-iconbtn--ghost" aria-label="Post actions" title="Actions"
              onClick={() => onAction('menu', item)}><MoreHorizontal size={13} /></button>
          )}
        </div>
      )}
    </div>
  );
}

export { ACTIONS as POST_ACTIONS };
