/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useEffect, useState } from 'react';
import { Copy, ExternalLink, PenSquare, RotateCcw, Send, Share2, Trash2 } from 'lucide-react';

import Alert from '../ui/Alert';
import Button from '../ui/Button';
import Drawer from '../ui/Drawer';
import Tabs from '../ui/Tabs';
import ChannelAvatar from './ChannelAvatar';
import PlatformPreview from './PlatformPreview';
import PostHistory from '../approvals/PostHistory';
import StatusPill from './StatusPill';
import { useIsMobile } from './ComposerDrawer';
import { calendarAPI, composerAPI, plannerAPI } from '../../services/api';
import { apiError, fmtDayTime } from './calendarUtils';

const METRICS = [
  ['impressions', 'Impressions'], ['reach', 'Reach'], ['likes', 'Likes'], ['comments', 'Comments'],
  ['shares', 'Shares'], ['saves', 'Saves'], ['video_views', 'Video views'],
];

function Comments({ item }) {
  const [list, setList] = useState(null);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const type = item.source.type;
  const id = item.source.id;
  useEffect(() => {
    let live = true;
    plannerAPI.comments.list(type, id).then((r) => { if (live) setList(r.data.items); })
      .catch(() => { if (live) setList([]); });
    return () => { live = false; };
  }, [type, id]);
  const add = async () => {
    if (!body.trim()) return;
    try {
      const r = await plannerAPI.comments.add({ post_type: type, post_id: id, body });
      setList((l) => [...(l || []), r.data]);
      setBody('');
    } catch (err) {
      setError(apiError(err, 'Could not add the comment.'));
    }
  };
  const remove = async (c) => {
    await plannerAPI.comments.remove(c.id).catch(() => null);
    setList((l) => l.filter((x) => x.id !== c.id));
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {error && <Alert variant="danger" onClose={() => setError('')}>{error}</Alert>}
      {list === null && <p style={{ color: 'var(--text-tertiary)', fontSize: 13 }}>Loading…</p>}
      {list?.length === 0 && <p style={{ color: 'var(--text-tertiary)', fontSize: 13, margin: 0 }}>No comments yet. Start the conversation with your team.</p>}
      {list?.map((c) => (
        <div key={c.id} style={{ border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-md)', padding: 8 }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12 }}>
            <strong>{c.author}</strong>
            {c.kind === 'approve' && <span style={{ fontSize: 11, color: 'var(--success)', fontWeight: 600 }}>✓ approved</span>}
            {c.kind === 'changes_requested' && <span style={{ fontSize: 11, color: 'var(--warning)', fontWeight: 600 }}>asked for changes</span>}
            {c.via_share_link && <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>via share link</span>}
            <span style={{ flex: 1 }} />
            <time style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{new Date(c.created_at).toLocaleString()}</time>
            {c.can_delete && (
              <button type="button" className="cal-iconbtn cal-iconbtn--ghost" aria-label="Delete comment" onClick={() => remove(c)}>
                <Trash2 size={12} />
              </button>
            )}
          </div>
          {c.body && <p style={{ margin: '4px 0 0', fontSize: 13, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{c.body}</p>}
        </div>
      ))}
      <label htmlFor="cal-comment" className="sr-only">Add a comment</label>
      <textarea id="cal-comment" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a comment for your team…"
        className="cal-date-input" style={{ maxWidth: '100%', width: '100%', height: 'auto', padding: 8 }} />
      <div><Button size="sm" icon={Send} disabled={!body.trim()} onClick={add}>Comment</Button></div>
    </div>
  );
}

/**
 * PostDetailDrawer — preview, statistics and the team comments of a post,
 * with the post actions.
 */
export default function PostDetailDrawer({ item, tz, open, onClose, onAction, onChanged, initialTab = 'preview' }) {
  const mobile = useIsMobile();
  const [tab, setTab] = useState(initialTab);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => { if (open) setTab(initialTab); }, [open, initialTab, item?.id]);
  useEffect(() => {
    if (!open || !item || item.kind === 'note') return undefined;
    let live = true;
    setDetail(null); setError('');
    const req = item.source.type === 'unified' ? composerAPI.posts.get(item.source.id) : calendarAPI.getPost(item.source.id);
    req.then((r) => { if (live) setDetail(r.data); }).catch((err) => { if (live) setError(apiError(err, 'Could not load the post.')); });
    return () => { live = false; };
  }, [open, item]);

  if (!item) return null;
  const text = item.source.type === 'unified'
    ? (detail?.platform_overrides?.[item.platform]?.content || detail?.content || item.text_preview)
    : (detail ? [detail.caption, detail.hashtags].filter(Boolean).join('\n\n') : item.text_preview);
  const media = item.source.type === 'unified' ? (detail?.media_urls || [])[0] : detail?.media_url;
  const safeMedia = media && /^https?:/.test(media) ? media : item.thumbnail;
  const when = item.start ? fmtDayTime(item.start, tz) : 'No date';

  const footer = (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', width: '100%' }}>
      {item.can_retry && <Button size="sm" icon={RotateCcw} onClick={() => onAction('retry', item)}>Retry</Button>}
      {item.kind !== 'occurrence' && <Button size="sm" variant="secondary" icon={Copy} onClick={() => onAction('duplicate', item)}>Duplicate</Button>}
      <Button size="sm" variant="secondary" icon={Share2} onClick={() => onAction('share', item)}>Share for approval</Button>
      {item.can_edit && <Button size="sm" variant="secondary" icon={PenSquare} onClick={() => onAction('edit', item)}>Open in editor</Button>}
      <span style={{ flex: 1 }} />
      {item.can_edit && <Button size="sm" variant="danger" icon={Trash2} onClick={() => onAction('delete', item)}>Delete</Button>}
    </div>
  );

  return (
    <Drawer open={open} onClose={onClose} title={item.title || item.platform_label || 'Post'} description={when}
      side={mobile ? 'bottom' : 'right'} width={Math.min(520, typeof window !== 'undefined' ? window.innerWidth : 520)}
      height={Math.round((typeof window !== 'undefined' ? window.innerHeight : 800) * 0.9)} footer={footer}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <ChannelAvatar name={item.account?.name || item.platform_label} src={item.account?.avatar} platform={item.platform} size={32} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{item.account?.name || item.platform_label}</div>
            <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>{item.platform_label}{item.client?.name ? ` · ${item.client.name}` : ''}</div>
          </div>
          <StatusPill status={item.status} />
        </div>
        {item.kind === 'occurrence' && <Alert variant="info">This is a future run of a repeating post. Edit the original post to change it.</Alert>}
        {item.status === 'failed' && item.error && <Alert variant="danger" title="Publishing failed">{item.error}</Alert>}
        {error && <Alert variant="danger">{error}</Alert>}
        <Tabs variant="underline" size="sm" value={tab} onChange={setTab} ariaLabel="Post details"
          tabs={[
            { value: 'preview', label: 'Preview' },
            { value: 'stats', label: 'Statistics' },
            { value: 'comments', label: `Comments${item.comment_count ? ` (${item.comment_count})` : ''}` },
            ...(item.source.type === 'unified' && item.kind !== 'occurrence' ? [{ value: 'history', label: 'History' }] : []),
          ]} />
        {tab === 'preview' && (
          <PlatformPreview platform={item.platform} name={item.account?.name || item.platform_label} avatar={item.account?.avatar}
            text={text || ''} media={safeMedia} when={when} />
        )}
        {tab === 'stats' && (
          item.metrics ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 8 }}>
              {METRICS.filter(([k]) => item.metrics[k] !== undefined).map(([k, label]) => (
                <div key={k} style={{ border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-md)', padding: 10 }}>
                  <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{label}</div>
                  <div style={{ fontSize: 18, fontWeight: 700 }}>{Number(item.metrics[k] || 0).toLocaleString()}</div>
                </div>
              ))}
            </div>
          ) : (
            <p style={{ fontSize: 13, color: 'var(--text-tertiary)', margin: 0 }}>
              {item.status === 'published' ? 'Statistics appear after the next sync.' : 'Statistics appear once the post is published.'}
            </p>
          )
        )}
        {tab === 'stats' && item.post_url && (
          <a href={item.post_url} target="_blank" rel="noreferrer noopener" style={{ fontSize: 13, display: 'inline-flex', gap: 4, alignItems: 'center' }}>
            View on {item.platform_label} <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
        {tab === 'comments' && item.kind !== 'occurrence' && <Comments item={item} />}
        {tab === 'comments' && item.kind === 'occurrence' && <p style={{ fontSize: 13 }}>Comments live on the original post.</p>}
        {tab === 'history' && <PostHistory postId={item.source.id} platform={item.platform} onChanged={onChanged} />}
      </div>
    </Drawer>
  );
}
