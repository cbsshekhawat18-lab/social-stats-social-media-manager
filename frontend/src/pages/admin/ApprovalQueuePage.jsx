/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * Approvals — the approval tracker. One place to see what waits for
 * sign-off, what was sent back, what changed after it was approved, which
 * platforms still need attention, and what went live; plus the audit log as
 * CSV. Backed by /api/approvals/tracker/ and /api/composer/posts/<id>/history/.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, ClipboardCheck, Download, ExternalLink, FileEdit, History, MessageSquareWarning,
  RefreshCw, X,
} from 'lucide-react';
import toast from 'react-hot-toast';

import PageHeader from '../../components/layout/PageHeader';
import PageContainer from '../../components/layout/PageContainer';
import Alert from '../../components/ui/Alert';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Drawer from '../../components/ui/Drawer';
import EmptyState from '../../components/ui/EmptyState';
import Input from '../../components/ui/Input';
import Select from '../../components/ui/Select';
import Skeleton from '../../components/ui/Skeleton';
import Switch from '../../components/ui/Switch';
import Tabs from '../../components/ui/Tabs';
import PostHistory from '../../components/approvals/PostHistory';
import ReviewDialog from '../../components/approvals/ReviewDialog';
import {
  APPROVAL_META, PLATFORM_STATE, downloadBlob, fmtWhen, toneBg, toneColor,
} from '../../components/approvals/approvalUtils';
import { useIsMobile } from '../../components/calendar/ComposerDrawer';
import { useCalendarChannels } from '../../hooks/useCalendarFeed';
import { useCurrentClientId } from '../../stores/appStore';
import { approvalTrackerAPI, composerAPI } from '../../services/api';
import '../../components/approvals/approvals.css';

const GROUPS = [
  { value: 'waiting',           label: 'Waiting',               empty: 'Nothing is waiting for approval.' },
  { value: 'changes_requested', label: 'Changes requested',     empty: 'No posts were sent back.' },
  { value: 'approved_outdated', label: 'Edited after approval', empty: 'No approved post was changed afterwards.' },
  { value: 'needs_attention',   label: 'Needs attention',       empty: 'Every platform is fine: no failures and nothing late.' },
  { value: 'recently_live',     label: 'Live this week',        empty: 'Nothing went live in the last 7 days.' },
  { value: 'audit',             label: 'Audit log' },
];

const PROBLEM_TEXT = {
  failed: (p) => `${p.label}: ${p.error || 'publishing failed'}`,
  overdue: () => 'Should have gone live by now but hasn’t.',
  stuck: () => 'Has been publishing for more than 30 minutes.',
};

function apiMessage(err, fallback) {
  const d = err?.response?.data;
  return d?.detail || d?.error || fallback;
}

function isoDay(d) {
  return d.toISOString().slice(0, 10);
}

function TrackerCard({ entry, group, base, showClient, onApprove, onReview, onHistory, busy }) {
  const meta = APPROVAL_META[entry.approval_state];
  const preview = entry.text_preview || '';
  const label = entry.title || (preview.length > 70 ? `${preview.slice(0, 70).trimEnd()}…` : preview) || 'Untitled post';
  const canDecide = ['draft', 'pending_approval', 'scheduled', 'failed'].includes(entry.status);
  return (
    <article className="ap-card" aria-label={label}>
      <div className="ap-card__main">
        <div className="ap-card__title">
          <strong>{label}</strong>
          {meta && (
            <span className="ap-chip" style={{ color: toneColor(meta.tone), background: toneBg(meta.tone) }}>
              <meta.icon size={11} aria-hidden="true" /> {meta.short}
            </span>
          )}
          <span className="ap-muted">v{entry.revision}</span>
          {showClient && <span className="ap-muted">· {entry.client.name}</span>}
        </div>
        {entry.title && entry.text_preview && <p className="ap-card__text">{entry.text_preview}</p>}
        <div className="ap-card__platforms">
          {entry.platforms.map((p) => {
            const st = PLATFORM_STATE[p.state] || PLATFORM_STATE.not_started;
            return p.url ? (
              <a key={p.platform} href={p.url} target="_blank" rel="noreferrer noopener" className="ap-chip"
                style={{ color: toneColor(st.tone), background: toneBg(st.tone) }}>
                {p.label}: {st.label} <ExternalLink size={10} aria-hidden="true" />
              </a>
            ) : (
              <span key={p.platform} className="ap-chip" style={{ color: toneColor(st.tone), background: toneBg(st.tone) }}>
                {p.label}: {st.label}
              </span>
            );
          })}
        </div>
        <div className="ap-card__meta">
          {entry.scheduled_at && <span>{entry.status === 'published' ? 'Planned' : 'Scheduled'} {fmtWhen(entry.scheduled_at)}</span>}
          {group === 'recently_live' && entry.published_at && <span>Live {fmtWhen(entry.published_at)}</span>}
          {entry.submitted_at && group === 'waiting' && (
            <span>Sent by {entry.submitted_by || 'the system'} {fmtWhen(entry.submitted_at)}
              {entry.waiting_hours != null && ` · waiting ${entry.waiting_hours < 1 ? 'under an hour' : `${Math.round(entry.waiting_hours)} h`}`}
            </span>
          )}
          {group === 'approved_outdated' && entry.approved_revision && (
            <span>Version {entry.approved_revision} was approved; now version {entry.revision}</span>
          )}
          {entry.created_by && <span>Written by {entry.created_by}</span>}
        </div>
        {entry.last_decision?.note && group === 'changes_requested' && (
          <p className="ap-quote">
            <strong>{entry.last_decision.actor}:</strong> {entry.last_decision.note}
          </p>
        )}
        {entry.problems.map((p, i) => (
          <div key={i} className="ap-problem"><AlertTriangle size={12} aria-hidden="true" /> {PROBLEM_TEXT[p.problem]?.(p)}</div>
        ))}
      </div>
      <div className="ap-card__actions">
        {entry.status === 'pending_approval' && (
          <Button size="sm" icon={CheckCircle2} loading={busy} onClick={() => onApprove(entry)}>
            Approve v{entry.revision}
          </Button>
        )}
        {canDecide && group !== 'recently_live' && (
          <>
            <Button size="sm" variant="secondary" icon={MessageSquareWarning} onClick={() => onReview('changes', entry)}>
              Request changes
            </Button>
            <Button size="sm" variant="ghost" icon={X} onClick={() => onReview('reject', entry)}>Reject</Button>
          </>
        )}
        <Button size="sm" variant="ghost" icon={History} onClick={() => onHistory(entry)}>History</Button>
        <Button size="sm" variant="ghost" icon={FileEdit} as={Link} to={`${base}/composer/${entry.id}`}>Edit</Button>
      </div>
    </article>
  );
}

function ApprovalSetting({ clientId, onChanged }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setState(null);
    approvalTrackerAPI.settings(clientId).then((r) => { if (live) setState(r.data); }).catch(() => null);
    return () => { live = false; };
  }, [clientId]);
  if (!state) return null;
  const toggle = async (e) => {
    const value = e.target.checked;
    setBusy(true);
    try {
      const r = await approvalTrackerAPI.saveSettings({ client_id: clientId, requires_approval: value });
      setState(r.data);
      const moved = r.data.moved_to_waiting;
      toast.success(value
        ? `Approval is on${moved ? `. ${moved} scheduled post${moved === 1 ? '' : 's'} now wait${moved === 1 ? 's' : ''} for approval` : ''}`
        : 'Approval is off. Posts already waiting stay in Waiting.');
      onChanged();
    } catch (err) {
      toast.error(apiMessage(err, 'Could not change the setting.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ap-setting">
      <Switch size="sm" checked={state.requires_approval} disabled={busy || !state.can_change} onChange={toggle}
        label="Posts need approval before they publish"
        description={state.can_change
          ? 'Every new or edited post waits here until someone approves that exact version.'
          : 'Only the customer or an admin can change this.'} />
    </div>
  );
}

function AuditExport({ clientId }) {
  const today = useMemo(() => new Date(), []);
  const [start, setStart] = useState(isoDay(new Date(today.getTime() - 29 * 86400000)));
  const [end, setEnd] = useState(isoDay(today));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const download = async () => {
    setBusy(true); setError('');
    try {
      const r = await approvalTrackerAPI.exportCsv({ start, end, ...(clientId ? { client_id: clientId } : {}) });
      downloadBlob(r.data, `approval-audit-${start}-${end}.csv`);
    } catch (err) {
      let msg = 'Could not create the file.';
      try { msg = JSON.parse(await err?.response?.data?.text?.())?.error || msg; } catch { /* keep default */ }
      setError(msg);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="ap-tracker" aria-labelledby="ap-audit">
      <h2 id="ap-audit" className="ap-h" style={{ fontSize: 15 }}>Audit log</h2>
      <p className="ap-muted" style={{ fontSize: 13 }}>
        Every version, approval, change request, rejection, reset and publish result, with who did it,
        through which channel and when. Up to 92 days per file.
      </p>
      {error && <Alert variant="danger" onClose={() => setError('')}>{error}</Alert>}
      <div className="ap-toolbar">
        <Input type="date" label="From" value={start} onChange={(e) => setStart(e.target.value)} />
        <Input type="date" label="To" value={end} onChange={(e) => setEnd(e.target.value)} />
        <Button icon={Download} loading={busy} onClick={download}>Download CSV</Button>
      </div>
    </section>
  );
}

export default function ApprovalQueuePage() {
  const location = useLocation();
  const mobile = useIsMobile();
  const isAdminArea = location.pathname.startsWith('/admin');
  const base = isAdminArea ? '/admin/analytics' : '/dashboard/analytics';
  const switcherClientId = useCurrentClientId();
  const [clientId, setClientId] = useState(isAdminArea ? switcherClientId || null : null);
  useEffect(() => { if (isAdminArea) setClientId(switcherClientId || null); }, [isAdminArea, switcherClientId]);

  const channelsQ = useCalendarChannels(null);
  const workspaces = channelsQ.data?.workspaces || [];
  const [tab, setTab] = useState('waiting');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [review, setReview] = useState(null);
  const [historyOf, setHistoryOf] = useState(null);

  const load = useCallback(() => {
    const ctrl = new AbortController();
    setError('');
    approvalTrackerAPI.tracker(clientId ? { client_id: clientId } : undefined, { signal: ctrl.signal })
      .then((r) => setData(r.data))
      .catch((err) => { if (err?.name !== 'CanceledError') setError(apiMessage(err, 'Could not load approvals.')); });
    return () => ctrl.abort();
  }, [clientId]);
  useEffect(() => load(), [load]);

  const approve = async (entry) => {
    setBusyId(entry.id);
    try {
      await composerAPI.posts.approve(entry.id, { revision: entry.revision });
      toast.success(`Approved version ${entry.revision}`);
      load();
    } catch (err) {
      toast.error(err?.response?.status === 409
        ? 'This post changed since the list loaded. Check the latest version.'
        : apiMessage(err, 'Approve failed'));
      load();
    } finally {
      setBusyId(null);
    }
  };

  const submitReview = async (text) => {
    const { mode, entry } = review;
    try {
      if (mode === 'reject') await composerAPI.posts.reject(entry.id, { reason: text });
      else await composerAPI.posts.requestChanges(entry.id, { note: text, revision: entry.revision });
    } catch (err) {
      throw new Error(err?.response?.status === 409
        ? 'This post changed since the list loaded. Close this and check the latest version.'
        : apiMessage(err, 'That didn’t work.'));
    }
    toast.success(mode === 'reject' ? 'Post rejected' : 'Sent back to the author');
    setReview(null);
    load();
  };

  const counts = data?.counts || {};
  const showClient = !clientId && workspaces.length > 1;
  const settingClientId = clientId || (workspaces.length === 1 ? workspaces[0].id : null);
  const list = data?.groups?.[tab] || [];
  const groupMeta = GROUPS.find((g) => g.value === tab);
  const waiting = counts.waiting || 0;

  return (
    <PageContainer>
      <PageHeader
        title="Approvals"
        subtitle={data ? `${waiting} waiting for approval · ${counts.needs_attention || 0} need attention` : 'Loading…'}
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={load}>Refresh</Button>}
      />
      <div className="ap-tracker">
        {workspaces.length > 1 && (
          <div style={{ maxWidth: 320 }}>
            <Select label="Customer" size="sm" value={clientId ? String(clientId) : ''}
              onChange={(v) => setClientId(v ? Number(v) : null)}
              options={[{ value: '', label: 'All customers' }, ...workspaces.map((w) => ({ value: String(w.id), label: w.name }))]} />
          </div>
        )}
        {settingClientId && <ApprovalSetting clientId={settingClientId} onChanged={load} />}
        <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
          <Tabs variant="underline" size="sm" value={tab} onChange={setTab} ariaLabel="Approval lists"
            tabs={GROUPS.map((g) => ({ value: g.value, label: g.label, badge: g.value === 'audit' ? 0 : counts[g.value] }))} />
        </div>
        {error && <Alert variant="danger" onClose={() => setError('')}>{error}</Alert>}
        {tab === 'audit' ? <AuditExport clientId={clientId} /> : (
          <>
            {!data && !error && <div aria-busy="true"><Skeleton variant="rect" height={96} /><Skeleton variant="rect" height={96} /></div>}
            {data && list.length === 0 && (
              <EmptyState icon={ClipboardCheck} title="All clear" description={groupMeta?.empty} />
            )}
            {list.length > 0 && (
              <div className="ap-cards">
                {list.map((entry) => (
                  <TrackerCard key={entry.id} entry={entry} group={tab} base={base} showClient={showClient}
                    busy={busyId === entry.id} onApprove={approve}
                    onReview={(mode, e) => setReview({ mode, entry: e })} onHistory={setHistoryOf} />
                ))}
              </div>
            )}
          </>
        )}
        {data && tab !== 'audit' && (
          <p className="ap-muted">
            <Badge variant="default">Tip</Badge> Open <strong>History</strong> on a post to see who approved which version and
            exactly what changed since.
          </p>
        )}
      </div>

      <ReviewDialog mode={review?.mode} open={!!review} onClose={() => setReview(null)} onSubmit={submitReview}
        postLabel={review ? (review.entry.title || review.entry.text_preview.slice(0, 40)) : ''} />
      <Drawer open={!!historyOf} onClose={() => setHistoryOf(null)} title="History"
        description={historyOf ? (historyOf.title || historyOf.text_preview.slice(0, 60)) : ''}
        side={mobile ? 'bottom' : 'right'} width={Math.min(560, typeof window !== 'undefined' ? window.innerWidth : 560)}
        height={Math.round((typeof window !== 'undefined' ? window.innerHeight : 800) * 0.9)}>
        {historyOf && (
          <PostHistory postId={historyOf.id} platform={historyOf.platforms[0]?.platform} onChanged={load} />
        )}
      </Drawer>
    </PageContainer>
  );
}
