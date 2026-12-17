/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import SocialPlatformIcon from '../ui/SocialPlatformIcon';

function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
}

/**
 * ChannelAvatar — the account picture with a small platform badge.
 *
 *   <ChannelAvatar name="Acme Page" src={logo} platform="facebook" size={28} />
 */
export default function ChannelAvatar({ name = '', src = '', platform = '', size = 28, title }) {
  const badge = Math.max(12, Math.round(size * 0.5));
  return (
    <span className="cal-avatar" style={{ width: size, height: size }} title={title || name}>
      {src ? (
        <img className="cal-avatar__img" src={src} alt="" width={size} height={size} loading="lazy" />
      ) : (
        <span className="cal-avatar__fallback" style={{ width: size, height: size, fontSize: Math.max(9, size * 0.38) }} aria-hidden="true">
          {initials(name)}
        </span>
      )}
      {platform && (
        <span className="cal-avatar__platform" style={{ width: badge, height: badge }} aria-hidden="true">
          <SocialPlatformIcon platform={platform} size={badge - 4} />
        </span>
      )}
    </span>
  );
}
