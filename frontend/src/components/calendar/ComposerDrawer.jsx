/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarPlus, Clock, ExternalLink, Eye, Sparkles } from 'lucide-react';

import Alert from '../ui/Alert';
import Button from '../ui/Button';
import Drawer from '../ui/Drawer';
import Input from '../ui/Input';
import Select from '../ui/Select';
import SocialPlatformIcon from '../ui/SocialPlatformIcon';
import AIPanel from './AIPanel';
import GhostTextarea from './GhostTextarea';
import PlatformPreview from './PlatformPreview';
import { composerAPI, plannerAPI } from '../../services/api';
import { apiError, fmtDayTime, fromLocalInput, toLocalInput } from './calendarUtils';

export const CHAR_LIMITS = {
  twitter: 280, x: 280, bluesky: 300, threads: 500, mastodon: 500, instagram: 2200, tiktok: 2200,
  facebook: 63206, linkedin: 3000, pinterest: 500, youtube: 5000, google_my_business: 1500, telegram: 4096,
};

function useIsMobile() {
  const get = () => (typeof window !== 'undefined' ? window.innerWidth <= 768 : false);
  const [mobile, setMobile] = useState(get);
  useEffect(() => {
    const on = () => setMobile(get());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return mobile;
}
export { useIsMobile };

/**
 * ComposerDrawer — quick composer opened from the calendar (empty slot, a
 * free schedule slot, Duplicate, or an idea). Creates a composer post; use
 * "Open full editor" for media uploads and the full preflight.
 */
export default function ComposerDrawer({
  open, onClose, clientId: fixedClientId, workspaces = [], channels = [], tz, prefill = {}, ai, onSaved, editorBase,
}) {
  const mobile = useIsMobile();
  const [clientId, setClientId] = useState(fixedClientId || null);
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [platforms, setPlatforms] = useState([]);
  const [overrides, setOverrides] = useState({});
  const [media, setMedia] = useState('');
  const [when, setWhen] = useState('');
  const [tags, setTags] = useState('');
  const [aiUsed, setAiUsed] = useState(false);
  const [showAI, setShowAI] = useState(false);
  const [preview, setPreview] = useState(false);
  const [best, setBest] = useState(null);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setClientId(fixedClientId || prefill.clientId || (workspaces.length === 1 ? workspaces[0].id : null));
    setText(prefill.text || '');
    setTitle(prefill.title || '');
    setPlatforms(prefill.platforms || (prefill.platform ? [prefill.platform] : []));
    setOverrides({});
    setMedia(prefill.mediaUrl || '');
    setWhen(prefill.scheduledAt ? toLocalInput(prefill.scheduledAt, tz) : '');
    setTags((prefill.tags || []).join(', '));
    setAiUsed(!!prefill.aiAssisted);
    setShowAI(false); setPreview(false); setError(''); setSaving('');
  }, [open]); // eslint-disable-line

  const clientChannels = useMemo(
    () => channels.filter((c) => !clientId || c.client_id === clientId),
    [channels, clientId],
  );
  const choices = useMemo(() => {
    const set = new Set(clientChannels.map((c) => c.platform));
    platforms.forEach((p) => set.add(p));
    return [...set];
  }, [clientChannels, platforms]);

  const firstPlatform = platforms[0] || '';
  useEffect(() => {
    if (!open || !clientId) { setBest(null); return; }
    let live = true;
    plannerAPI.bestTimes({ client_id: clientId, platform: firstPlatform || undefined })
      .then((r) => { if (live) setBest(r.data); })
      .catch(() => { if (live) setBest(null); });
    return () => { live = false; };
  }, [open, clientId, firstPlatform]);

  const limit = platforms.length ? Math.min(...platforms.map((p) => CHAR_LIMITS[p] || 2200)) : null;
  const tight = platforms.length ? platforms.reduce((a, p) => ((CHAR_LIMITS[p] || 2200) < (CHAR_LIMITS[a] || 2200) ? p : a), platforms[0]) : '';
  const whenDate = fromLocalInput(when, tz);
  const account = clientChannels.find((c) => c.platform === firstPlatform);
  const aiOn = !!(ai?.enabled && clientId);

  const toggle = (p) => setPlatforms((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));

  async function save(mode) {
    setError('');
    if (!clientId) { setError('Pick a customer first.'); return; }
    if (!text.trim()) { setError('Write the post text first.'); return; }
    if (mode !== 'draft' && platforms.length === 0) { setError('Pick at least one channel.'); return; }
    let at = whenDate;
    if (mode === 'schedule' && (!at || at <= new Date())) { setError('Pick a date and time in the future.'); return; }
    setSaving(mode);
    try {
      if (mode === 'next') {
        const r = await plannerAPI.nextSlot({ client_id: clientId, platform: firstPlatform || undefined });
        at = new Date(r.data.scheduled_at);
      }
      const tagList = tags.split(',').map((t) => t.trim()).filter(Boolean);
      const created = await composerAPI.posts.create({
        client: clientId, title: title.trim(), content: text, target_platforms: platforms,
        media_type: media ? 'image' : 'text', media_urls: media ? [media] : [], tags: tagList,
        platform_overrides: overrides, ai_generated: aiUsed,
      });
      let post = created.data;
      if (mode === 'draft' && at) {
        post = (await composerAPI.posts.reschedule(post.id, at.toISOString())).data;
      } else if (mode !== 'draft') {
        post = (await composerAPI.posts.schedule(post.id, at.toISOString())).data;
      }
      onSaved?.(post, mode === 'draft' ? 'Draft saved' : `Scheduled for ${fmtDayTime(at, tz)}`);
      onClose();
    } catch (err) {
      setError(apiError(err, 'Could not save the post.'));
    } finally {
      setSaving('');
    }
  }

  const body = (
    <div style={{ display: 'grid', gridTemplateColumns: showAI && !mobile ? 'minmax(0, 1fr) 320px' : 'minmax(0, 1fr)', gap: 16 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
        {error && <Alert variant="danger" onClose={() => setError('')}>{error}</Alert>}
        {!fixedClientId && workspaces.length > 1 && (
          <Select label="Customer" value={clientId ? String(clientId) : ''} onChange={(v) => setClientId(v ? Number(v) : null)}
            options={[{ value: '', label: 'Pick a customer' }, ...workspaces.map((w) => ({ value: String(w.id), label: w.name }))]} />
        )}
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: 'var(--text-secondary)' }}>Channels</div>
          {choices.length === 0 && <p style={{ fontSize: 12, color: 'var(--text-tertiary)', margin: 0 }}>Connect a channel in Settings to post.</p>}
          <div className="cal-chips" role="group" aria-label="Channels">
            {choices.map((p) => (
              <button key={p} type="button" className="cal-chip" aria-pressed={platforms.includes(p)} onClick={() => toggle(p)}>
                <SocialPlatformIcon platform={p} size={13} />
                {clientChannels.find((c) => c.platform === p)?.platform_label || p}
              </button>
            ))}
          </div>
        </div>
        <Input label="Title (internal, optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
        <div>
          <label htmlFor="cal-composer-text" style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between' }}>
            <span>Post text</span>
            {limit && (
              <span style={{ color: text.length > limit ? 'var(--danger)' : 'var(--text-tertiary)', fontWeight: 500 }}>
                {text.length}/{limit}{tight ? ` (${tight})` : ''}
              </span>
            )}
          </label>
          <GhostTextarea id="cal-composer-text" value={text} onChange={setText} clientId={clientId} platform={firstPlatform}
            autocomplete={!!(aiOn && ai?.autocomplete_enabled)} onAccept={() => setAiUsed(true)} />
          {aiUsed && <span className="cal-ai-tag" style={{ marginTop: 4 }}><Sparkles size={11} aria-hidden="true" /> AI-assisted</span>}
        </div>
        <Input label="Image URL (optional)" value={media} onChange={(e) => setMedia(e.target.value)} placeholder="https://…" />
        <div>
          <label htmlFor="cal-composer-when" style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
            Date and time <span style={{ fontWeight: 400, color: 'var(--text-tertiary)' }}>({tz})</span>
          </label>
          <input id="cal-composer-when" type="datetime-local" className="cal-date-input" style={{ maxWidth: '100%', width: '100%', height: 36 }}
            value={when} onChange={(e) => setWhen(e.target.value)} />
          {best?.times?.length > 0 && (
            <div className="cal-chips" style={{ marginTop: 6 }} aria-label="Good times to post">
              <span style={{ fontSize: 11, color: 'var(--text-tertiary)', alignSelf: 'center' }}>
                <Clock size={11} aria-hidden="true" /> Good times{best.source === 'analytics' ? ' (your analytics)' : best.source === 'schedule' ? ' (your schedule)' : ''}:
              </span>
              {best.times.map((t) => (
                <button key={t.next_at} type="button" className="cal-chip" onClick={() => setWhen(toLocalInput(t.next_at, tz))}>{t.label}</button>
              ))}
            </div>
          )}
        </div>
        <Input label="Tags or campaign (comma separated)" value={tags} onChange={(e) => setTags(e.target.value)} />
        {preview && (
          <PlatformPreview platform={firstPlatform} name={account?.name || 'Your account'} avatar={account?.avatar}
            text={overrides[firstPlatform]?.content || text} media={media} when={whenDate ? fmtDayTime(whenDate, tz) : ''} />
        )}
      </div>
      {showAI && aiOn && (
        <div style={{ borderLeft: mobile ? 'none' : '1px solid var(--border-subtle)', paddingLeft: mobile ? 0 : 16, minWidth: 0 }}>
          <AIPanel clientId={clientId} text={text} platforms={platforms} mediaUrl={media} quota={ai?.quota}
            onClose={() => setShowAI(false)}
            onInsert={(value, opts = {}) => {
              setAiUsed(true);
              if (opts.altText) {
                setOverrides((o) => Object.fromEntries(platforms.map((p) => [p, { ...(o[p] || {}), alt_text: value }])));
              } else setText((cur) => (opts.replace || !cur.trim() ? value : `${cur.trim()}\n\n${value}`));
            }}
            onUsePlatform={(p, value) => { setAiUsed(true); setOverrides((o) => ({ ...o, [p]: { ...(o[p] || {}), content: value } })); }} />
          {Object.keys(overrides).some((p) => overrides[p]?.content) && (
            <p style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Custom text for: {Object.keys(overrides).filter((p) => overrides[p]?.content).join(', ')}
            </p>
          )}
        </div>
      )}
    </div>
  );

  const footer = (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', width: '100%' }}>
      {aiOn && !showAI && <Button variant="secondary" icon={Sparkles} onClick={() => setShowAI(true)}>AI</Button>}
      <Button variant="ghost" icon={Eye} onClick={() => setPreview((v) => !v)} disabled={!firstPlatform}>{preview ? 'Hide preview' : 'Preview'}</Button>
      {editorBase && (
        <Button variant="ghost" icon={ExternalLink} as={Link} to={`${editorBase}`}>Full editor</Button>
      )}
      <span style={{ flex: 1 }} />
      <Button variant="secondary" loading={saving === 'draft'} disabled={!!saving} onClick={() => save('draft')}>Save draft</Button>
      <Button variant="secondary" icon={CalendarPlus} loading={saving === 'next'} disabled={!!saving || !platforms.length}
        onClick={() => save('next')}>Add to next free slot</Button>
      <Button loading={saving === 'schedule'} disabled={!!saving} onClick={() => save('schedule')}>Schedule</Button>
    </div>
  );

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  return (
    <Drawer open={open} onClose={onClose} title={prefill.heading || 'New post'}
      description={whenDate ? fmtDayTime(whenDate, tz) : 'No date yet: it will be saved as an idea.'}
      side={mobile ? 'bottom' : 'right'} width={Math.min(showAI ? 940 : 600, vw)} height={Math.round(vh * 0.92)} footer={footer}>
      {body}
    </Drawer>
  );
}
