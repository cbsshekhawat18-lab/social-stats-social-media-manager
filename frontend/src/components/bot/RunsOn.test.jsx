/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { render, screen } from '@testing-library/react';

import RunsOn, { flowChannels } from './RunsOn';

jest.mock('../../services/api', () => ({ botAPI: {} }));

describe('flowChannels', () => {
  it('uses the API list, then trigger_config.channels, and keeps CTWA on WhatsApp', () => {
    expect(flowChannels({ trigger_type: 'keyword', channels: ['telegram'] })).toEqual(['telegram']);
    expect(flowChannels({ trigger_type: 'keyword', trigger_config: {} })).toEqual(['whatsapp', 'telegram']);
    expect(flowChannels({ trigger_type: 'keyword', trigger_config: { channels: ['whatsapp'] } })).toEqual(['whatsapp']);
    expect(flowChannels({ trigger_type: 'ctwa_ad', channels: ['whatsapp', 'telegram'] })).toEqual(['whatsapp']);
  });

  it('renders a badge per channel', () => {
    render(<RunsOn flow={{ trigger_type: 'keyword', channels: ['whatsapp', 'telegram'] }} />);
    expect(screen.getByText('Runs on')).toBeInTheDocument();
    expect(screen.getByText('WhatsApp')).toBeInTheDocument();
    expect(screen.getByText('Telegram')).toBeInTheDocument();
  });
});
