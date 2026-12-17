/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';

import Alert from '../ui/Alert';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import SocialPlatformIcon from '../ui/SocialPlatformIcon';
import { plannerAPI } from '../../services/api';
import { apiError, fmtDayTime } from './calendarUtils';

/**
 * PlanWeekModal — "Plan my week": a goal and a number of posts in, a list
 * of ideas with suggested times out. Only the ticked ideas are added, and
 * only as DRAFTS. Nothing is scheduled or published.
 */
export default function PlanWeekModal({ open, onClose, clientId, channels = [], tz, dates = [], onAdded }) {
  const [goal, setGoal] = useState('');
  const [count, setCount] = useState(5);
  const [platforms, setPlatforms] = useState([]);
  const [ideas, setIdeas] = useState(null);
  const [ticked, setTicked] = useState({});
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const abort = useRef(null);
  const available = [...new Set(channels.filter((c) => c.client_id === clientId).map((c) => c.platform))];

  useEffect(() => {
    if (!open) { abort.current?.abort(); return; }
    setIdeas(null); setTicked({}); setError('');
    setPlatforms(available);
    if (dates.length) setCount(Math.min(14, Math.max(1, dates.length)));
  }, [open]); // eslint-disable-line

  const generate = async () => {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setLoading(true); setError(''); setIdeas(null);
    try {
      const r = await plannerAPI.ai.planWeek({ client_id: clientId, goal, count, platforms, dates }, { signal: ctrl.signal });
      setIdeas(r.data.ideas);
      setTicked(Object.fromEntries(r.data.ideas.map((i) => [i.key, true])));
    } catch (err) {
      if (err?.code === 'ERR_CANCELED' || err?.name === 'CanceledError') return;
      setError(apiError(err, 'The AI could not plan the week right now. Please try again.'));
    } finally {
      if (abort.current === ctrl) setLoading(false);
    }
  };
  const chosen = (ideas || []).filter((i) => ticked[i.key]);
  const add = async () => {
    setAdding(true); setError('');
    try {
      const r = await plannerAPI.ai.addDrafts({ client_id: clientId, goal, ideas: chosen });
      onAdded?.(r.data.created);
      onClose();
    } catch (err) {
      setError(apiError(err, 'Could not add the drafts.'));
    } finally {
      setAdding(false);
    }
  };

  const footer = ideas ? (
    <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', width: '100%', flexWrap: 'wrap' }}>
      <Button variant="ghost" onClick={() => setIdeas(null)}>Back</Button>
      <Button loading={adding} disabled={!chosen.length} onClick={add}>
        Add {chosen.length} as draft{chosen.length === 1 ? '' : 's'}
      </Button>
    </div>
  ) : null;

  return (
    <Modal open={open} onClose={onClose} title="Plan my week" size="lg" footer={footer}
      description="The AI suggests posts and times. You review them; ticked ideas are added as drafts only.">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {error && <Alert variant="danger" onClose={() => setError('')}>{error}</Alert>}
        {!ideas && (
          <>
            {dates.length > 0 && <Alert variant="info">Planning for {dates.length} empty day{dates.length === 1 ? '' : 's'}.</Alert>}
            <label style={{ fontSize: 12, fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 4 }}>
              What is this week about?
              <textarea rows={3} value={goal} onChange={(e) => setGoal(e.target.value)} className="cal-date-input"
                style={{ maxWidth: '100%', height: 'auto', padding: 8 }} placeholder="e.g. Launch our new winter menu and get bookings" />
            </label>
            <label style={{ fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
              Number of posts
              <input type="number" min={1} max={14} value={count} onChange={(e) => setCount(Number(e.target.value) || 1)}
                className="cal-date-input" style={{ width: 70 }} />
            </label>
            {available.length > 0 && (
              <div className="cal-chips" role="group" aria-label="Channels">
                {available.map((p) => (
                  <button key={p} type="button" className="cal-chip" aria-pressed={platforms.includes(p)}
                    onClick={() => setPlatforms((c) => (c.includes(p) ? c.filter((x) => x !== p) : [...c, p]))}>
                    <SocialPlatformIcon platform={p} size={12} />{p}
                  </button>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Button icon={Sparkles} disabled={!goal.trim() || loading} onClick={generate}>Suggest posts</Button>
              {loading && (
                <span role="status" style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 13, color: 'var(--text-secondary)' }}>
                  Planning… <Button size="sm" variant="ghost" onClick={() => { abort.current?.abort(); setLoading(false); }}>Cancel</Button>
                </span>
              )}
            </div>
          </>
        )}
        {ideas && ideas.length === 0 && <Alert variant="info">No ideas came back. Try a more specific goal.</Alert>}
        {ideas && ideas.map((idea) => (
          <label key={idea.key} className="cal-ai-suggestion" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
            <input type="checkbox" checked={!!ticked[idea.key]} onChange={() => setTicked((t) => ({ ...t, [idea.key]: !t[idea.key] }))}
              aria-label={`Add "${idea.title || idea.text.slice(0, 40)}"`} style={{ marginTop: 3 }} />
            <span style={{ minWidth: 0, flex: 1 }}>
              <span className="cal-ai-tag"><Sparkles size={11} aria-hidden="true" /> AI suggestion · draft</span>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, color: 'var(--text-secondary)', margin: '4px 0' }}>
                <SocialPlatformIcon platform={idea.platform} size={12} /> {idea.platform}
                {idea.scheduled_at && <> · {fmtDayTime(idea.scheduled_at, tz)}</>}
              </span>
              <strong style={{ display: 'block', fontSize: 13 }}>{idea.title}</strong>
              <span style={{ display: 'block', fontSize: 13, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{idea.text}</span>
              {idea.why && <span style={{ display: 'block', fontSize: 11, color: 'var(--text-tertiary)', marginTop: 4 }}>Why: {idea.why}</span>}
            </span>
          </label>
        ))}
      </div>
    </Modal>
  );
}
