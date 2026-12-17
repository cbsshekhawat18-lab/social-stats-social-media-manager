/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import BotConversationsPage from './BotConversationsPage';
import { botConversationAPI, botAPI } from '../../services/api';

jest.mock('../../services/api', () => ({
  botConversationAPI: { list: jest.fn() },
  botAPI: { list: jest.fn() },
}));
jest.mock('../../components/layout/PageHeader', () => ({ title, actions }) => (
  <div><h1>{title}</h1>{actions}</div>
));

const ROWS = [
  { id: 1, contact_name: 'Asha', contact_phone: '+919800000001', contact_channel: 'whatsapp',
    contact_display: 'Asha', flow_name: 'Welcome', triggered_via: 'keyword', status: 'completed',
    lead_captured: false, started_at: '2026-12-01T10:00:00Z' },
  { id: 2, contact_name: '', contact_phone: 'tg:55501', contact_channel: 'telegram', contact_username: 'ravi_k',
    contact_display: '@ravi_k', flow_name: null, triggered_via: 'ai_agent', status: 'active',
    ai_takeover_active: true, lead_captured: true, lead: 9, started_at: '2026-12-02T10:00:00Z' },
];

function renderPage() {
  return render(<MemoryRouter><BotConversationsPage /></MemoryRouter>);
}

describe('BotConversationsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    botConversationAPI.list.mockResolvedValue({ data: ROWS });
    botAPI.list.mockResolvedValue({ data: [] });
  });

  it('shows a channel badge and a safe name, never the tg: id', async () => {
    renderPage();
    expect(await screen.findByText('@ravi_k')).toBeInTheDocument();
    expect(screen.getByText('Asha')).toBeInTheDocument();
    expect(screen.queryByText(/tg:/)).not.toBeInTheDocument();
    // WhatsApp keeps its phone line; Telegram has none.
    expect(screen.getByText('+919800000001')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Telegram' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'WhatsApp' })).toBeInTheDocument();
    expect(screen.getAllByText('AI agent').length).toBeGreaterThan(0);
  });

  it('filters by channel', async () => {
    renderPage();
    await screen.findByText('@ravi_k');
    fireEvent.click(screen.getByRole('combobox', { name: 'Channel' }));
    fireEvent.click(within(screen.getByRole('listbox')).getByText('Telegram'));
    await waitFor(() => expect(botConversationAPI.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ channel: 'telegram' }),
    ));
  });
});
