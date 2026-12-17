/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useDraggable } from '@dnd-kit/core';
import { Lightbulb, Sparkles } from 'lucide-react';

import SocialPlatformIcon from '../ui/SocialPlatformIcon';

function Idea({ idea, onOpen, draggable }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `idea:${idea.id}`, data: { idea }, disabled: !draggable,
  });
  const text = idea.title || idea.text_preview || 'Untitled idea';
  return (
    <div
      ref={setNodeRef}
      className="cal-idea"
      style={{ opacity: isDragging ? 0.4 : 1 }}
      {...(draggable ? attributes : {})}
      {...(draggable ? listeners : {})}
      role="button"
      tabIndex={0}
      aria-roledescription={draggable ? 'draggable idea' : 'idea'}
      aria-label={`Idea: ${text}`}
      onClick={() => onOpen(idea)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); onOpen(idea); return; }
        listeners?.onKeyDown?.(e);
      }}
    >
      <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginBottom: 2 }}>
        {(idea.platforms || []).slice(0, 3).map((p) => <SocialPlatformIcon key={p} platform={p} size={11} />)}
        {idea.ai_assisted && <Sparkles size={11} aria-label="AI-assisted" style={{ color: 'var(--module-ai)' }} />}
      </div>
      <div style={{ overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{text}</div>
    </div>
  );
}

/** Undated drafts. Drag one onto the calendar to give it a date. */
export default function BacklogPanel({ items = [], onOpen, draggable = true, loading = false }) {
  return (
    <section className="cal-side__section" aria-label="Ideas">
      <h3><Lightbulb size={11} aria-hidden="true" /> Ideas ({items.length})</h3>
      {loading && <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>Loading…</div>}
      {!loading && items.length === 0 && (
        <p style={{ fontSize: 12, color: 'var(--text-tertiary)', margin: 0 }}>
          Drafts without a date show up here. Drag one onto a day to plan it.
        </p>
      )}
      <div style={{ maxHeight: 280, overflowY: 'auto' }}>
        {items.map((idea) => <Idea key={idea.id} idea={idea} onOpen={onOpen} draggable={draggable} />)}
      </div>
    </section>
  );
}
