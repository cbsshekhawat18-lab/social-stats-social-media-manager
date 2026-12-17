/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import TelegramSettingsPage, { describeError } from './TelegramSettingsPage';
import { telegramAPI } from '../services/api';

jest.mock('../services/api', () => ({
  telegramAPI: {
    get: jest.fn(), connect: jest.fn(), disconnect: jest.fn(), test: jest.fn(), refreshWebhook: jest.fn(),
  },
}));
jest.mock('../components/layout/PageHeader', () => ({ title }) => <h1>{title}</h1>);

const BOT = {
  id: 1, bot_id: 777, bot_username: 'acme_bot', bot_name: 'Acme', link: 'https://t.me/acme_bot',
  is_active: true, has_token: true, webhook_url: 'https://api.example.com/api/telegram/webhook/k/',
  webhook_set_at: '2026-12-01T10:00:00Z', last_error: '', created_at: '2026-12-01T10:00:00Z',
};

const apiError = (status, data) => Object.assign(new Error(`HTTP ${status}`), { response: { status, data } });

describe('TelegramSettingsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.confirm = jest.fn(() => true);
  });

  it('connects a bot with its token and shows the username and link', async () => {
    telegramAPI.get.mockResolvedValue({ data: { connected: false, bot: null } });
    telegramAPI.connect.mockResolvedValue({ data: { connected: true, bot: BOT } });
    render(<TelegramSettingsPage />);

    const connect = await screen.findByRole('button', { name: 'Connect' });
    expect(connect).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText(/123456789/), { target: { value: ' 123:abc ' } });
    fireEvent.click(connect);

    await waitFor(() => expect(telegramAPI.connect).toHaveBeenCalledWith('123:abc'));
    expect(await screen.findByText('@acme_bot')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /t\.me\/acme_bot/ })).toHaveAttribute('href', 'https://t.me/acme_bot');
    expect(screen.queryByPlaceholderText(/123456789/)).not.toBeInTheDocument();
  });

  it('shows why a token was refused', async () => {
    telegramAPI.get.mockResolvedValue({ data: { connected: false, bot: null } });
    telegramAPI.connect.mockRejectedValue(apiError(400, { token: ['Telegram rejected this token.'] }));
    render(<TelegramSettingsPage />);
    fireEvent.change(await screen.findByPlaceholderText(/123456789/), { target: { value: '1:x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Telegram rejected this token.');
  });

  it('shows a saved webhook problem', async () => {
    telegramAPI.get.mockResolvedValue({ data: { connected: true, bot: { ...BOT, webhook_set_at: null,
      last_error: 'Webhook not registered: set BACKEND_PUBLIC_URL to the public https address.' } } });
    render(<TelegramSettingsPage />);
    expect(await screen.findByText(/set BACKEND_PUBLIC_URL/)).toBeInTheDocument();
    expect(screen.getByText('Not registered')).toBeInTheDocument();
  });

  it('tests the bot and reports the webhook', async () => {
    telegramAPI.get.mockResolvedValue({ data: { connected: true, bot: BOT } });
    telegramAPI.test.mockResolvedValue({ data: { ok: true, bot: { username: 'acme_bot' },
      webhook: { registered: true, pending_updates: 2, last_error: '' } } });
    render(<TelegramSettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Test/ }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Connected as @acme_bot. Webhook is registered. 2 update(s) waiting.');
  });

  it('re-registers the webhook and shows a failure reason', async () => {
    telegramAPI.get.mockResolvedValue({ data: { connected: true, bot: BOT } });
    telegramAPI.refreshWebhook.mockRejectedValueOnce(apiError(400, { ok: false, connected: true,
      bot: { ...BOT, last_error: 'Webhook not registered: bad URL' } }));
    render(<TelegramSettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Re-register webhook/ }));
    await waitFor(() => expect(screen.getAllByText('Webhook not registered: bad URL').length).toBeGreaterThan(0));
    // The saved reason is shown as text, never as a garbled object.
    expect(document.body.textContent).not.toMatch(/object Object/);

    telegramAPI.refreshWebhook.mockResolvedValueOnce({ data: { ok: true, connected: true, bot: BOT } });
    fireEvent.click(screen.getByRole('button', { name: /Re-register webhook/ }));
    expect(await screen.findByText('Webhook registered with Telegram.')).toBeInTheDocument();
  });

  it('disconnects after confirming', async () => {
    telegramAPI.get.mockResolvedValue({ data: { connected: true, bot: BOT } });
    telegramAPI.disconnect.mockResolvedValue({});
    render(<TelegramSettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Disconnect/ }));
    await waitFor(() => expect(telegramAPI.disconnect).toHaveBeenCalled());
    expect(await screen.findByPlaceholderText(/123456789/)).toBeInTheDocument();
  });

  it('keeps the bot when disconnect is cancelled', async () => {
    window.confirm = jest.fn(() => false);
    telegramAPI.get.mockResolvedValue({ data: { connected: true, bot: BOT } });
    render(<TelegramSettingsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Disconnect/ }));
    expect(telegramAPI.disconnect).not.toHaveBeenCalled();
    expect(screen.getByText('@acme_bot')).toBeInTheDocument();
  });

  it('never shows a token', async () => {
    telegramAPI.get.mockResolvedValue({ data: { connected: true, bot: BOT } });
    const { container } = render(<TelegramSettingsPage />);
    await screen.findByText('@acme_bot');
    expect(container.textContent).not.toMatch(/\d+:[A-Za-z0-9_-]{30,}/);
  });
});

describe('describeError', () => {
  it('reads detail, field errors and plain errors', () => {
    expect(describeError(apiError(409, { detail: 'Already connected' }))).toBe('Already connected');
    expect(describeError(apiError(400, { token: ['Bad', 'token'] }))).toBe('Bad token');
    expect(describeError(new Error('offline'))).toBe('offline');
  });
});
