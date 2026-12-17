/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useEffect, useRef, useState } from 'react';
import { Hash, Image as ImageIcon, Languages, PenLine, Shuffle, Sparkles, Wand2, X } from 'lucide-react';

import Alert from '../ui/Alert';
import Button from '../ui/Button';
import { plannerAPI } from '../../services/api';
import { apiError } from './calendarUtils';

const TOOLS = [
  { key: 'write',     label: 'Write from idea',    icon: PenLine },
  { key: 'rewrite',   label: 'Rewrite',            icon: Wand2 },
  { key: 'adapt',     label: 'Adapt per platform', icon: Shuffle },
  { key: 'hashtags',  label: 'Hashtags',           icon: Hash },
  { key: 'alt_text',  label: 'Alt text',           icon: ImageIcon },
  { key: 'translate', label: 'Translate',          icon: Languages },
];
const STYLES = [
  { key: 'shorter', label: 'Shorter' }, { key: 'longer', label: 'Longer' },
  { key: 'friendlier', label: 'Friendlier' }, { key: 'professional', label: 'More professional' },
];

/**
 * AIPanel — one side panel for every AI helper. Results are suggestions
 * marked as drafts; nothing changes until the user clicks Insert / Replace.
 */
export default function AIPanel({ clientId, text = '', platforms = [], mediaUrl = '', quota, onInsert, onUsePlatform, onClose }) {
  const [tool, setTool] = useState('write');
  const [idea, setIdea] = useState('');
  const [language, setLanguage] = useState('Spanish');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [left, setLeft] = useState(quota?.remaining ?? null);
  const abort = useRef(null);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { setResult(null); setError(''); }, [tool]);

  const run = async (extra = {}) => {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setLoading(true); setError(''); setResult(null);
    try {
      const res = await plannerAPI.ai.assist({
        client_id: clientId, action: tool, text, platforms, idea, language, image_url: mediaUrl, ...extra,
      }, { signal: ctrl.signal });
      setResult(res.data);
      if (res.data?.quota) setLeft(res.data.quota.remaining);
    } catch (err) {
      if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return;
      setError(apiError(err, 'The AI could not answer right now. Please try again.'));
    } finally {
      if (abort.current === ctrl) setLoading(false);
    }
  };
  const cancel = () => { abort.current?.abort(); setLoading(false); };
  const needsText = ['rewrite', 'adapt', 'hashtags', 'translate'].includes(tool);
  let missing = '';
  if (needsText && !text.trim()) missing = 'Write some text in the post first.';
  else if (tool === 'adapt' && platforms.length === 0) missing = 'Pick at least one channel first.';
  else if (tool === 'alt_text' && !mediaUrl) missing = 'Add an image URL to the post first.';

  return (
    <section aria-label="AI assistant" style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Sparkles size={16} style={{ color: 'var(--module-ai)' }} aria-hidden="true" />
        <strong style={{ flex: 1 }}>AI assistant</strong>
        {left !== null && <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{left} requests left today</span>}
        {onClose && (
          <button type="button" className="cal-iconbtn cal-iconbtn--ghost" aria-label="Close AI assistant" onClick={onClose}><X size={14} /></button>
        )}
      </div>
      <div className="cal-chips" role="group" aria-label="AI tool">
        {TOOLS.map(({ key, label, icon: Icon }) => (
          <button key={key} type="button" className="cal-chip" aria-pressed={tool === key} onClick={() => setTool(key)}>
            <Icon size={12} aria-hidden="true" />{label}
          </button>
        ))}
      </div>

      {tool === 'write' && (
        <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
          Your idea
          <textarea className="cal-date-input" style={{ maxWidth: '100%', height: 70, padding: 8 }} value={idea}
            onChange={(e) => setIdea(e.target.value)} placeholder="e.g. 20% off all coffee this weekend" />
        </label>
      )}
      {tool === 'translate' && (
        <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
          Into
          <input className="cal-date-input" value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Language" />
        </label>
      )}
      {missing && <Alert variant="info">{missing}</Alert>}

      {!missing && (
        tool === 'rewrite' ? (
          <div className="cal-chips">
            {STYLES.map((s) => (
              <Button key={s.key} size="sm" variant="secondary" disabled={loading} onClick={() => run({ style: s.key })}>{s.label}</Button>
            ))}
          </div>
        ) : (
          <Button size="sm" icon={Sparkles} disabled={loading || (tool === 'write' && !idea.trim())} onClick={() => run()}>
            {TOOLS.find((t) => t.key === tool)?.label}
          </Button>
        )
      )}

      {loading && (
        <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text-secondary)' }}>
          Thinking…
          <Button size="sm" variant="ghost" onClick={cancel}>Cancel</Button>
        </div>
      )}
      {error && <Alert variant="danger" onClose={() => setError('')}>{error}</Alert>}

      {result && result.suggestions?.length === 0 && <Alert variant="info">No suggestions this time. Try again or change the text.</Alert>}
      {result?.suggestions?.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {tool === 'hashtags' ? (
            <div className="cal-ai-suggestion">
              <span className="cal-ai-tag"><Sparkles size={11} aria-hidden="true" /> AI suggestion · draft</span>
              <p style={{ margin: '6px 0', fontSize: 13 }}>{result.suggestions.map((h) => h.text).join(' ')}</p>
              <Button size="sm" onClick={() => onInsert(`${text.trim()}\n\n${result.suggestions.map((h) => h.text).join(' ')}`, { replace: true })}>
                Add to post
              </Button>
            </div>
          ) : result.suggestions.map((s, i) => (
            <div key={i} className="cal-ai-suggestion">
              <span className="cal-ai-tag">
                <Sparkles size={11} aria-hidden="true" /> AI suggestion · draft{s.platform ? ` · ${s.platform}` : ''}
                {s.limit ? ` · ${s.length}/${s.limit}` : ''}
              </span>
              {s.over_limit && <div style={{ color: 'var(--danger)', fontSize: 11 }}>Over the character limit</div>}
              <p style={{ margin: '6px 0', fontSize: 13, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{s.text}</p>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {s.platform && onUsePlatform ? (
                  <Button size="sm" onClick={() => onUsePlatform(s.platform, s.text)}>Use for {s.platform}</Button>
                ) : tool === 'alt_text' ? (
                  <Button size="sm" onClick={() => onInsert(s.text, { altText: true })}>Use as alt text</Button>
                ) : (
                  <>
                    <Button size="sm" onClick={() => onInsert(s.text, { replace: true })}>Replace text</Button>
                    <Button size="sm" variant="secondary" onClick={() => onInsert(s.text, { replace: false })}>Insert below</Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      <p style={{ fontSize: 11, color: 'var(--text-tertiary)', margin: 0 }}>
        AI never publishes or schedules anything. Check suggestions before you use them.
      </p>
    </section>
  );
}
