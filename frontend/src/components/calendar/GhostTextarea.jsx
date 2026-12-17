/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useEffect, useRef, useState } from 'react';

import { plannerAPI } from '../../services/api';

/**
 * GhostTextarea — a textarea with optional AI autocomplete. When enabled,
 * after a short pause the next few words appear in grey; Tab accepts them,
 * any other key dismisses them. Each keystroke cancels the pending request.
 */
export default function GhostTextarea({ value, onChange, clientId, platform, autocomplete = false, onAccept, id, rows = 7, ...rest }) {
  const [ghost, setGhost] = useState('');
  const timer = useRef(null);
  const abort = useRef(null);
  const ref = useRef(null);
  const layer = useRef(null);

  useEffect(() => () => { clearTimeout(timer.current); abort.current?.abort(); }, []);
  useEffect(() => {
    setGhost('');
    clearTimeout(timer.current);
    abort.current?.abort();
    if (!autocomplete || !clientId || (value || '').trim().length < 12) return undefined;
    timer.current = setTimeout(async () => {
      const el = ref.current;
      if (el && el.selectionStart !== value.length) return;
      const ctrl = new AbortController();
      abort.current = ctrl;
      try {
        const res = await plannerAPI.ai.autocomplete({ client_id: clientId, text: value, platform }, { signal: ctrl.signal });
        if (!ctrl.signal.aborted) setGhost(res.data?.completion || '');
      } catch { /* silent: autocomplete is optional */ }
    }, 800);
    return () => clearTimeout(timer.current);
  }, [value, autocomplete, clientId, platform]);

  return (
    <div className="cal-ghost">
      <div className="cal-ghost__layer" ref={layer} aria-hidden="true">
        {value}<span>{ghost}</span>
      </div>
      <textarea
        id={id}
        ref={ref}
        value={value}
        rows={rows}
        onChange={(e) => { setGhost(''); onChange(e.target.value); }}
        onScroll={(e) => { if (layer.current) layer.current.scrollTop = e.currentTarget.scrollTop; }}
        onKeyDown={(e) => {
          if (ghost && e.key === 'Tab') {
            e.preventDefault();
            onChange(value + ghost);
            onAccept?.();
            setGhost('');
          } else if (ghost && e.key === 'Escape') {
            setGhost('');
          }
        }}
        aria-describedby={ghost ? `${id}-ghost` : undefined}
        style={{
          width: '100%', boxSizing: 'border-box', padding: '10px 12px', fontSize: 14, lineHeight: 1.5,
          fontFamily: 'inherit', resize: 'vertical', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-default)',
          background: 'transparent', color: 'var(--text-primary)', position: 'relative',
        }}
        {...rest}
      />
      {ghost && <span id={`${id}-ghost`} className="sr-only">Suggestion: {ghost}. Press Tab to accept.</span>}
    </div>
  );
}
