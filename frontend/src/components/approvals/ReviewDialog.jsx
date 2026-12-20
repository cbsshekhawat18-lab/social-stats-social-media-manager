/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useEffect, useState } from 'react';

import Alert from '../ui/Alert';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import Textarea from '../ui/Textarea';

const COPY = {
  changes: {
    title: 'Request changes',
    description: 'The author sees your note in the post’s comments and history. Any approval is cleared.',
    label: 'What should change?',
    button: 'Send back',
    variant: 'primary',
  },
  reject: {
    title: 'Reject post',
    description: 'The post is cancelled and won’t publish. Your reason is kept in its history.',
    label: 'Reason',
    button: 'Reject post',
    variant: 'danger',
  },
};

/**
 * ReviewDialog — asks for the note that "Request changes" and "Reject" need.
 * `onSubmit(text)` returns a promise; errors are shown in the dialog.
 */
export default function ReviewDialog({ mode, open, onClose, onSubmit, postLabel }) {
  const copy = COPY[mode] || COPY.changes;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (open) { setText(''); setError(''); setBusy(false); } }, [open, mode]);

  const submit = async () => {
    if (!text.trim()) return;
    setBusy(true); setError('');
    try {
      await onSubmit(text.trim());
    } catch (err) {
      setError(err?.message || 'Something went wrong. Try again.');
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} size="sm" title={copy.title}
      description={postLabel ? `${copy.description} — “${postLabel}”` : copy.description}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={copy.variant} onClick={submit} loading={busy} disabled={!text.trim()}>{copy.button}</Button>
        </>
      )}>
      {error && <Alert variant="danger" onClose={() => setError('')}>{error}</Alert>}
      <Textarea label={copy.label} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000}
        showCount minRows={3} autoFocus />
    </Modal>
  );
}
