/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ExternalLink, MessageSquareWarning, RefreshCw } from 'lucide-react';

import Alert from '../ui/Alert';
import Button from '../ui/Button';
import Select from '../ui/Select';
import Skeleton from '../ui/Skeleton';
import ReviewDialog from './ReviewDialog';
import {
  APPROVAL_META, CHANNEL_TEXT, PLATFORM_STATE, diffWords, fmtWhen, revisionText, toneBg, toneColor,
} from './approvalUtils';
import { composerAPI } from '../../services/api';
import './approvals.css';

const REVIEWABLE = ['pending', 'approved_outdated', 'changes_requested', 'not_approved'];

function apiMessage(err, fallback) {
  const d = err?.response?.data;
  return d?.detail || d?.error || fallback;
}

function Banner({ data }) {
  const a = data.approval;
  const meta = APPROVAL_META[a.state];
  if (!meta) {
    return <p className="ap-muted">This workspace doesn’t require approval for this post.</p>;
  }
  const Icon = meta.icon;
  const via = CHANNEL_TEXT[a.approved_via] || '';
  let text;
  if (a.state === 'approved') {
    text = a.approved_revision
      ? `Version ${a.approved_revision} approved by ${a.approved_by || 'someone'} ${via}, ${fmtWhen(a.approved_at)}.`
      : `Approved by ${a.approved_by || 'someone'}${a.approved_at ? `, ${fmtWhen(a.approved_at)}` : ''}.`;
  } else if (a.state === 'approved_outdated') {
    text = `Version ${a.approved_revision} was approved by ${a.approved_by || 'someone'} ${via}, ${fmtWhen(a.approved_at)}. `
      + `The post was edited afterwards (now version ${data.revision}), so it needs approval again.`;
  } else if (a.state === 'pending') {
    text = `Version ${data.revision} is waiting for approval.`;
  } else if (a.state === 'changes_requested') {
    const ev = [...data.events].reverse().find((e) => e.kind === 'changes_requested');
    text = ev ? `${ev.actor} asked for changes ${CHANNEL_TEXT[ev.channel] || ''}: “${ev.note}”` : 'Changes were requested.';
  } else if (a.state === 'rejected') {
    const ev = [...data.events].reverse().find((e) => e.kind === 'rejected');
    text = ev ? `Rejected by ${ev.actor}: “${ev.note}”` : 'Rejected.';
  } else {
    text = `Version ${data.revision} hasn’t been approved yet.`;
  }
  return (
    <div className="ap-banner" role="status" style={{ background: toneBg(meta.tone), borderColor: toneColor(meta.tone) }}>
      <Icon size={16} aria-hidden="true" style={{ color: toneColor(meta.tone), flex: '0 0 auto', marginTop: 2 }} />
      <div>
        <strong>{meta.label}</strong>
        <div>{text}</div>
        {a.self_approved && a.state === 'approved' && (
          <div className="ap-flag">Approved by the person who wrote it.</div>
        )}
      </div>
    </div>
  );
}

function Platforms({ rows }) {
  if (!rows.length) return null;
  return (
    <section aria-labelledby="ap-live">
      <h4 id="ap-live" className="ap-h">Did it go live?</h4>
      <ul className="ap-list">
        {rows.map((p) => {
          const st = PLATFORM_STATE[p.state] || PLATFORM_STATE.not_started;
          return (
            <li key={p.platform} className="ap-platform">
              <span className="ap-platform__name">{p.label}</span>
              <span className="ap-chip" style={{ color: toneColor(st.tone), background: toneBg(st.tone) }}>{st.label}</span>
              {p.revision && <span className="ap-muted">version {p.revision}</span>}
              {p.completed_at && p.state === 'live' && <span className="ap-muted">{fmtWhen(p.completed_at)}</span>}
              {p.url && (
                <a href={p.url} target="_blank" rel="noreferrer noopener" className="ap-link">
                  View post <ExternalLink size={11} aria-hidden="true" />
                </a>
              )}
              {p.error && <span className="ap-error">{p.error}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Compare({ data, platform }) {
  const revs = data.revisions;
  const approved = data.approval.approved_revision;
  const current = data.revision;
  const defaultFrom = approved && approved !== current ? approved : Math.max(1, current - 1);
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(current);
  useEffect(() => { setFrom(defaultFrom); setTo(current); }, [defaultFrom, current]);
  const a = revs.find((r) => r.number === Number(from));
  const b = revs.find((r) => r.number === Number(to));
  const parts = useMemo(() => diffWords(revisionText(a, platform), revisionText(b, platform)), [a, b, platform]);
  if (revs.length < 2) return null;
  const options = revs.map((r) => ({
    value: String(r.number),
    label: `Version ${r.number}${r.number === approved ? ' (approved)' : ''}${r.number === current ? ' (current)' : ''}`,
  }));
  const changed = parts.some((p) => p.type !== 'same');
  return (
    <section aria-labelledby="ap-compare">
      <h4 id="ap-compare" className="ap-h">Compare versions</h4>
      <div className="ap-compare__pick">
        <Select size="sm" label="From" options={options} value={String(from)} onChange={setFrom} />
        <Select size="sm" label="To" options={options} value={String(to)} onChange={setTo} />
      </div>
      <p className="ap-diff" data-testid="version-diff">
        {parts.map((p, i) => (
          p.type === 'same' ? <span key={i}>{p.text}</span>
            : p.type === 'added' ? <ins key={i}><span className="sr-only">added: </span>{p.text}</ins>
              : <del key={i}><span className="sr-only">removed: </span>{p.text}</del>
        ))}
      </p>
      {!changed && <p className="ap-muted">The text is the same; other details (media, platforms or title) changed.</p>}
    </section>
  );
}

function Timeline({ events }) {
  const list = [...events].reverse();
  return (
    <section aria-labelledby="ap-timeline">
      <h4 id="ap-timeline" className="ap-h">Timeline</h4>
      <ol className="ap-timeline">
        {list.map((e) => (
          <li key={e.id} className={`ap-event ap-event--${e.kind}`}>
            <div className="ap-event__head">
              <strong>{e.label}</strong>
              {e.platform_label && <span className="ap-muted">· {e.platform_label}</span>}
              {e.revision && <span className="ap-muted">· v{e.revision}</span>}
              <span style={{ flex: 1 }} />
              <time dateTime={e.created_at} className="ap-muted">{fmtWhen(e.created_at)}</time>
            </div>
            <div className="ap-muted">
              {e.actor}{e.channel !== 'system' && e.channel !== 'team' ? ` ${CHANNEL_TEXT[e.channel]}` : ''}
              {e.share_link ? ` (“${e.share_link}”)` : ''}
              {e.metadata?.self_approved ? ' · approved own post' : ''}
            </div>
            {e.kind === 'rescheduled' && e.metadata?.to && (
              <div className="ap-muted">{e.metadata.from ? `${fmtWhen(e.metadata.from)} → ` : ''}{fmtWhen(e.metadata.to)}</div>
            )}
            {e.note && <p className="ap-note">{e.note}</p>}
            {e.metadata?.url && (
              <a href={e.metadata.url} target="_blank" rel="noreferrer noopener" className="ap-link">
                View post <ExternalLink size={11} aria-hidden="true" />
              </a>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * PostHistory — the approval audit trail of one composer post: approval
 * state, review actions, per-platform go-live status, version diff and the
 * event timeline.
 */
export default function PostHistory({ postId, platform, canReview = true, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [stale, setStale] = useState(false);

  const load = useCallback(() => {
    const ctrl = new AbortController();
    setError('');
    composerAPI.posts.history(postId, { signal: ctrl.signal })
      .then((r) => { setData(r.data); setStale(false); })
      .catch((err) => { if (err?.name !== 'CanceledError') setError(apiMessage(err, 'Could not load the history.')); });
    return () => ctrl.abort();
  }, [postId]);
  useEffect(() => load(), [load]);

  const handle = async (fn, { quiet = false } = {}) => {
    setBusy(true); setError('');
    try {
      await fn();
      load();
      onChanged?.();
    } catch (err) {
      if (err?.response?.status === 409) setStale(true);
      else if (!quiet) setError(apiMessage(err, 'That didn’t work. Try again.'));
      throw err;
    } finally {
      setBusy(false);
    }
  };

  if (error && !data) return <Alert variant="danger">{error}</Alert>;
  if (!data) return <div aria-busy="true"><Skeleton variant="text" lines={3} /></div>;

  const reviewable = canReview && REVIEWABLE.includes(data.approval.state)
    && ['draft', 'pending_approval', 'scheduled', 'failed'].includes(data.status);

  return (
    <div className="ap-history">
      <Banner data={data} />
      {stale && (
        <Alert variant="warning" title="This post changed">
          Someone edited it since you opened it. Review the latest version before you approve.
          <div style={{ marginTop: 6 }}><Button size="sm" variant="secondary" icon={RefreshCw} onClick={load}>Load latest</Button></div>
        </Alert>
      )}
      {error && <Alert variant="danger" onClose={() => setError('')}>{error}</Alert>}
      {reviewable && !stale && (
        <div className="ap-actions">
          {data.status === 'pending_approval' && (
            <Button size="sm" icon={CheckCircle2} loading={busy}
              onClick={() => handle(() => composerAPI.posts.approve(postId, { revision: data.revision })).catch(() => null)}>
              Approve version {data.revision}
            </Button>
          )}
          <Button size="sm" variant="secondary" icon={MessageSquareWarning} disabled={busy}
            onClick={() => setDialog('changes')}>Request changes</Button>
        </div>
      )}
      <Platforms rows={data.platforms} />
      <Compare data={data} platform={platform} />
      <Timeline events={data.events} />
      <ReviewDialog mode={dialog} open={!!dialog} onClose={() => setDialog(null)}
        onSubmit={(note) => handle(() => composerAPI.posts.requestChanges(postId, { note, revision: data.revision }), { quiet: true })
          .then(() => setDialog(null))
          .catch((err) => {
            if (err?.response?.status === 409) { setDialog(null); return; }
            throw new Error(apiMessage(err, 'Could not send it back.'));
          })} />
    </div>
  );
}
