/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * Public, read-only calendar a team shares with its customer. No login.
 * The customer can approve a post or ask for changes.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, MessageSquareWarning } from 'lucide-react';

import PageContainer from '../components/layout/PageContainer';
import Alert from '../components/ui/Alert';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import Input from '../components/ui/Input';
import Skeleton from '../components/ui/Skeleton';
import ChannelAvatar from '../components/calendar/ChannelAvatar';
import PlatformPreview from '../components/calendar/PlatformPreview';
import StatusPill from '../components/calendar/StatusPill';
import { apiError, fmtDayTime, groupByDay, keyLabel } from '../components/calendar/calendarUtils';
import { plannerAPI } from '../services/api';
import '../components/calendar/calendar.css';

function PostRow({ item, tz, decision, canFeedback, name, onDecide, onReload }) {
  const [mode, setMode] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  useEffect(() => { setStale(false); }, [item.revision]);
  const send = async (kind) => {
    setBusy(true); setError('');
    try {
      await onDecide(item, kind, message);
      setMode(null); setMessage('');
    } catch (err) {
      if (err?.response?.status === 409) setStale(true);
      else setError(apiError(err, 'Could not send. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  // The decision is about an older version if the team edited the post since.
  const decidedOlder = decision?.revision && item.revision && decision.revision !== item.revision;
  return (
    <article className="cal-agenda__row" style={{ alignItems: 'flex-start', flexWrap: 'wrap', contentVisibility: 'visible' }}>
      <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <ChannelAvatar name={item.account?.name || item.platform_label} src={item.account?.avatar} platform={item.platform} size={28} />
          <strong style={{ fontSize: 14 }}>{item.platform_label}</strong>
          <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>{item.start ? fmtDayTime(item.start, tz) : ''}</span>
          <StatusPill status={item.status} />
          {item.revision > 0 && <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>Version {item.revision}</span>}
          {decision?.decision === 'approve' && !decidedOlder && <span style={{ color: 'var(--success)', fontSize: 12, fontWeight: 600 }}>✓ Approved</span>}
          {decision?.decision === 'changes_requested' && !decidedOlder && <span style={{ color: 'var(--warning)', fontSize: 12, fontWeight: 600 }}>Changes requested</span>}
        </div>
        {decidedOlder && (
          <Alert variant="info">
            {decision.decision === 'approve' ? 'You approved' : 'You asked for changes on'} version {decision.revision}.
            The team has updated the post since. Please review this version.
          </Alert>
        )}
        {stale && (
          <Alert variant="warning" title="This post changed">
            The team edited it after you opened this page. Reload to see the latest version before you decide.
            <div style={{ marginTop: 6 }}><Button size="sm" variant="secondary" onClick={onReload}>Reload</Button></div>
          </Alert>
        )}
        <PlatformPreview platform={item.platform} name={item.account?.name || item.platform_label} avatar={item.account?.avatar}
          text={item.text_preview} media={item.thumbnail} when={item.start ? fmtDayTime(item.start, tz) : ''} />
        {error && <Alert variant="danger">{error}</Alert>}
        {canFeedback && mode === null && !stale && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button size="sm" variant="success" icon={CheckCircle2} disabled={busy || !name.trim()} onClick={() => send('approve')}>Approve</Button>
            <Button size="sm" variant="secondary" icon={MessageSquareWarning} disabled={!name.trim()} onClick={() => setMode('changes')}>Request changes</Button>
          </div>
        )}
        {mode === 'changes' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label htmlFor={`msg-${item.id}`} style={{ fontSize: 12, fontWeight: 600 }}>What should change?</label>
            <textarea id={`msg-${item.id}`} rows={3} value={message} onChange={(e) => setMessage(e.target.value)}
              className="cal-date-input" style={{ maxWidth: '100%', height: 'auto', padding: 8 }} />
            <div style={{ display: 'flex', gap: 8 }}>
              <Button size="sm" disabled={busy || !message.trim()} onClick={() => send('changes_requested')}>Send</Button>
              <Button size="sm" variant="ghost" onClick={() => setMode(null)}>Cancel</Button>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}

export default function PublicCalendarSharePage() {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [name, setName] = useState(() => { try { return window.localStorage.getItem('ss.share.name') || ''; } catch { return ''; } });

  const load = useCallback(() => {
    let live = true;
    plannerAPI.public.get(token)
      .then((r) => { if (live) setData(r.data); })
      .catch((err) => { if (live) setError(apiError(err, 'This link is invalid, has expired or was turned off.')); });
    return () => { live = false; };
  }, [token]);
  useEffect(() => load(), [load]);

  const tz = data?.timezone || 'UTC';
  const byDay = useMemo(() => groupByDay(data?.items || [], tz), [data, tz]);
  const decide = async (item, kind, message) => {
    try { window.localStorage.setItem('ss.share.name', name); } catch { /* ignore */ }
    await plannerAPI.public.feedback(token, { post: item.source, decision: kind, message, name, revision: item.revision });
    setData((d) => ({ ...d, decisions: { ...d.decisions, [`${item.source.type}:${item.source.id}`]: { decision: kind, revision: item.revision } } }));
  };

  return (
    <PageContainer width="sm">
      <main style={{ padding: '24px 0', display: 'flex', flexDirection: 'column', gap: 16 }}>
        {error && <EmptyState icon={MessageSquareWarning} title="Link not available" description={error} />}
        {!error && !data && <div aria-busy="true"><Skeleton variant="text" lines={2} /><Skeleton variant="rect" height={300} /></div>}
        {data && (
          <>
            <header>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Content plan</p>
              <h1 style={{ margin: '4px 0', fontSize: 24 }}>{data.workspace}</h1>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                {data.label ? `${data.label} · ` : ''}Times in {tz} · Link works until {new Date(data.expires_at).toLocaleDateString()}
              </p>
            </header>
            {data.allow_feedback && (
              <div style={{ maxWidth: 320 }}>
                <Input label="Your name (shown to the team)" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
            )}
            {data.items.length === 0 && <EmptyState title="Nothing to review" description="There are no posts in this plan yet." />}
            {Object.keys(byDay).sort().map((day) => (
              <section key={day} aria-label={keyLabel(day)}>
                <h2 style={{ fontSize: 15, margin: '8px 0' }}>{keyLabel(day)}</h2>
                {byDay[day].map((it) => (it.kind === 'note' ? (
                  <div key={it.id} className="cal-note" style={{ whiteSpace: 'normal', marginBottom: 6 }}>📝 {it.title}</div>
                ) : (
                  <PostRow key={it.id} item={it} tz={tz} name={name} canFeedback={data.allow_feedback}
                    decision={data.decisions?.[`${it.source.type}:${it.source.id}`]} onDecide={decide} onReload={load} />
                )))}
              </section>
            ))}
          </>
        )}
      </main>
    </PageContainer>
  );
}
