/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { render, screen } from '@testing-library/react';

import ChannelBadge, { channelLabel, contactDisplayName } from './ChannelBadge';

describe('ChannelBadge', () => {
  it('shows the channel name with its icon', () => {
    const { container } = render(<ChannelBadge channel="telegram" />);
    expect(screen.getByText('Telegram')).toBeInTheDocument();
    expect(container.querySelector('.channel-badge--telegram')).not.toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('icon-only badges still have an accessible name', () => {
    render(<ChannelBadge channel="whatsapp" showLabel={false} size="sm" />);
    expect(screen.getByRole('img', { name: 'WhatsApp' })).toBeInTheDocument();
    expect(screen.queryByText('WhatsApp')).not.toBeInTheDocument();
  });

  it('treats unknown or missing channels as WhatsApp', () => {
    render(<ChannelBadge />);
    expect(screen.getByText('WhatsApp')).toBeInTheDocument();
    expect(channelLabel('sms')).toBe('WhatsApp');
  });
});

describe('contactDisplayName', () => {
  it('prefers the name, then @username, then phone or "Telegram user"', () => {
    expect(contactDisplayName({ name: 'Asha', username: 'asha', channel: 'telegram', phone: 'tg:1' })).toBe('Asha');
    expect(contactDisplayName({ name: '', username: 'meera', channel: 'telegram', phone: 'tg:2' })).toBe('@meera');
    expect(contactDisplayName({ channel: 'telegram', phone: 'tg:3' })).toBe('Telegram user');
    expect(contactDisplayName({ channel: 'whatsapp', phone: '919800000001' })).toBe('919800000001');
  });

  it('never shows the internal tg: id, whatever the shape', () => {
    const shapes = [
      { contact_name: '', contact_phone: 'tg:42' },
      { contact_display: 'tg:42', contact_channel: 'telegram' },
      { name: 'tg:42' },
      { phone: 'tg:42' },
      { contact_phone: 'tg:42', contact_username: 'ravi' },
    ];
    shapes.forEach((s) => expect(contactDisplayName(s)).not.toMatch(/^tg:/));
    expect(contactDisplayName({ contact_phone: 'tg:42', contact_username: 'ravi' })).toBe('@ravi');
  });

  it('uses the server-provided safe name when there is one', () => {
    expect(contactDisplayName({ contact_display: '@meera', contact_name: '' })).toBe('@meera');
    expect(contactDisplayName({ display_name: 'Ravi' })).toBe('Ravi');
    expect(contactDisplayName(null)).toBe('Unknown contact');
  });
});
