/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { Bookmark, Heart, MessageCircle, Repeat2, Send, Share2, ThumbsUp } from 'lucide-react';

import ChannelAvatar from './ChannelAvatar';

const KIND = {
  instagram: 'instagram', facebook: 'facebook', linkedin: 'linkedin',
  twitter: 'x', x: 'x', threads: 'x', bluesky: 'x', mastodon: 'x',
};
export const PREVIEW_PLATFORMS = ['instagram', 'facebook', 'linkedin', 'x'];

function Text({ text, limit }) {
  const over = limit && text.length > limit;
  return (
    <div className="cal-preview__text">
      {over ? <>{text.slice(0, limit)}<mark style={{ background: 'var(--danger-bg)', color: 'var(--text-primary)' }}>{text.slice(limit)}</mark></> : text}
      {!text && <span style={{ color: 'var(--text-tertiary)' }}>Your text will appear here.</span>}
    </div>
  );
}

/**
 * PlatformPreview — an approximate mock-up of how a post will look.
 * Not pixel-exact: networks change their layout often.
 */
export default function PlatformPreview({ platform, name = 'Your account', avatar = '', text = '', media = '', when = '' }) {
  const kind = KIND[platform] || 'generic';
  const head = (sub) => (
    <div className="cal-preview__head">
      <ChannelAvatar name={name} src={avatar} size={32} />
      <div style={{ minWidth: 0 }}>
        <div className="cal-preview__name">{name}</div>
        <div className="cal-preview__sub">{sub}</div>
      </div>
    </div>
  );
  const img = (wide) => media ? (
    <img className={`cal-preview__media${wide ? ' cal-preview__media--wide' : ''}`} src={media} alt="" loading="lazy" />
  ) : null;

  if (kind === 'instagram') {
    return (
      <figure className="cal-preview" aria-label="Instagram preview" style={{ margin: 0 }}>
        {head('Instagram')}
        {img(false) || <div className="cal-preview__media" aria-hidden="true" />}
        <div className="cal-preview__bar" aria-hidden="true"><Heart size={18} /><MessageCircle size={18} /><Send size={18} />
          <span style={{ flex: 1 }} /><Bookmark size={18} /></div>
        <Text text={text} limit={2200} />
      </figure>
    );
  }
  if (kind === 'x') {
    return (
      <figure className="cal-preview" aria-label="X preview" style={{ margin: 0 }}>
        {head(`@${name.replace(/\s+/g, '').toLowerCase()} · ${when || 'now'}`)}
        <Text text={text} limit={280} />
        {img(true)}
        <div className="cal-preview__bar" aria-hidden="true"><MessageCircle size={16} /><Repeat2 size={16} /><Heart size={16} /><Share2 size={16} /></div>
      </figure>
    );
  }
  if (kind === 'linkedin') {
    return (
      <figure className="cal-preview" aria-label="LinkedIn preview" style={{ margin: 0 }}>
        {head(`${when || 'Now'} · Public`)}
        <Text text={text} limit={3000} />
        {img(true)}
        <div className="cal-preview__bar" aria-hidden="true"><ThumbsUp size={16} /> Like <MessageCircle size={16} /> Comment <Repeat2 size={16} /> Repost</div>
      </figure>
    );
  }
  return (
    <figure className="cal-preview" aria-label={`${kind === 'facebook' ? 'Facebook' : 'Post'} preview`} style={{ margin: 0 }}>
      {head(`${when || 'Now'}${kind === 'facebook' ? ' · Public' : ''}`)}
      <Text text={text} />
      {img(true)}
      <div className="cal-preview__bar" aria-hidden="true"><ThumbsUp size={16} /> Like <MessageCircle size={16} /> Comment <Share2 size={16} /> Share</div>
    </figure>
  );
}
