/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useEffect, useState } from 'react';
import { Copy, Link2, XCircle } from 'lucide-react';

import Alert from '../ui/Alert';
import Button from '../ui/Button';
import Input from '../ui/Input';
import Modal from '../ui/Modal';
import Select from '../ui/Select';
import Switch from '../ui/Switch';
import { plannerAPI } from '../../services/api';
import { apiError, keyLabel } from './calendarUtils';

/**
 * ShareLinkModal — create a read-only link for a customer (no login). They
 * can approve posts or ask for changes; links expire and can be turned off.
 */
export default function ShareLinkModal({ open, onClose, clientId, range, post }) {
  const [links, setLinks] = useState([]);
  const [label, setLabel] = useState('');
  const [days, setDays] = useState('14');
  const [feedback, setFeedback] = useState(true);
  const [scope, setScope] = useState('range');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(null);

  useEffect(() => {
    if (!open || !clientId) return;
    setError(''); setScope(post ? 'post' : 'range');
    setLabel(post ? 'Post for approval' : `Plan ${keyLabel(range.start, { day: 'numeric', month: 'short' })} – ${keyLabel(range.end, { day: 'numeric', month: 'short' })}`);
    plannerAPI.shareLinks.list({ client_id: clientId }).then((r) => setLinks(r.data.items)).catch(() => setLinks([]));
  }, [open, clientId, post, range.start, range.end]);

  const urlOf = (l) => `${window.location.origin}${l.path}`;
  const copy = async (l) => {
    try { await navigator.clipboard.writeText(urlOf(l)); setCopied(l.id); } catch { setCopied(null); }
  };
  const create = async () => {
    setBusy(true); setError('');
    try {
      const body = { client_id: clientId, label, expires_in_days: Number(days), allow_feedback: feedback };
      if (scope === 'post' && post) body.post_refs = [post.source];
      else { body.start_date = range.start; body.end_date = range.end; }
      const r = await plannerAPI.shareLinks.create(body);
      setLinks((l) => [r.data, ...l]);
      copy(r.data);
    } catch (err) {
      setError(apiError(err, 'Could not create the link.'));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (l) => {
    try {
      const r = await plannerAPI.shareLinks.revoke(l.id);
      setLinks((all) => all.map((x) => (x.id === l.id ? r.data : x)));
    } catch (err) {
      setError(apiError(err, 'Could not turn the link off.'));
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Share with your customer" size="md"
      description="A read-only link. No login needed. They can approve posts or ask for changes.">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {!clientId && <Alert variant="info">Pick a customer in the sidebar first.</Alert>}
        {error && <Alert variant="danger" onClose={() => setError('')}>{error}</Alert>}
        {clientId && (
          <>
            {post && (
              <Select label="What to share" value={scope} onChange={setScope}
                options={[{ value: 'post', label: 'Only this post' }, { value: 'range', label: 'Everything in the current view' }]} />
            )}
            <Input label="Name (only you see it)" value={label} onChange={(e) => setLabel(e.target.value)} />
            <Select label="Link stops working after" value={days} onChange={setDays}
              options={[['1', '1 day'], ['7', '7 days'], ['14', '14 days'], ['30', '30 days'], ['90', '90 days']].map(([value, l]) => ({ value, label: l }))} />
            <Switch label="Let them approve or ask for changes" checked={feedback} onChange={(e) => setFeedback(e.target.checked)} />
            <div><Button icon={Link2} loading={busy} onClick={create}>Create link and copy</Button></div>
          </>
        )}
        {links.length > 0 && (
          <div>
            <h3 style={{ fontSize: 12, color: 'var(--text-tertiary)', textTransform: 'uppercase', margin: '8px 0' }}>Links</h3>
            {links.map((l) => (
              <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: '1px solid var(--border-subtle)', flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{l.label || 'Share link'}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                    {l.is_active ? `Expires ${new Date(l.expires_at).toLocaleDateString()}` : (l.revoked_at ? 'Turned off' : 'Expired')}
                    {' · '}{l.view_count} view{l.view_count === 1 ? '' : 's'}
                  </div>
                </div>
                {l.is_active && (
                  <>
                    <Button size="sm" variant="secondary" icon={Copy} onClick={() => copy(l)}>{copied === l.id ? 'Copied' : 'Copy'}</Button>
                    <Button size="sm" variant="ghost" icon={XCircle} onClick={() => revoke(l)}>Turn off</Button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
