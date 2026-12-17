/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import ContactsPage from './WhatsAppContactsPage';
import { whatsappAPI } from '../services/api';

jest.mock('../services/api', () => ({
  whatsappAPI: {
    contacts: { list: jest.fn(), importCSV: jest.fn(), exportCSV: jest.fn(), delete: jest.fn() },
    lists: { list: jest.fn(), create: jest.fn() },
  },
}));
jest.mock('../components/layout/PageHeader', () => ({ title, subtitle, actions }) => (
  <div><h1>{title}</h1><p>{subtitle}</p>{actions}</div>
));

const WA = [{ id: 1, phone: '+919800000001', name: 'Asha', channel: 'whatsapp', display_name: 'Asha',
  opt_in_status: 'opted_in', tags: [], within_24h_window: true }];
const TG = [
  { id: 2, phone: 'tg:101', name: '', username: 'ravi_k', channel: 'telegram', display_name: '@ravi_k',
    opt_in_status: 'pending', tags: [] },
  { id: 3, phone: 'tg:102', name: '', username: '', channel: 'telegram', display_name: 'Telegram user',
    opt_in_status: 'pending', tags: [] },
];

let location;
function LocationSpy() { location = useLocation(); return null; }

function renderPage(path = '/admin/messaging/contacts') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="*" element={<><ContactsPage /><LocationSpy /></>} /></Routes>
    </MemoryRouter>,
  );
}

describe('Contacts page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    whatsappAPI.lists.list.mockResolvedValue({ data: [] });
    whatsappAPI.contacts.list.mockImplementation((params) => Promise.resolve({
      data: params.channel === 'telegram' ? TG : WA,
    }));
  });

  it('opens on the WhatsApp tab with import and lists', async () => {
    renderPage();
    expect(await screen.findByText('Asha')).toBeInTheDocument();
    expect(whatsappAPI.contacts.list).toHaveBeenCalledWith(expect.objectContaining({ channel: 'whatsapp' }));
    expect(screen.getByRole('tab', { name: 'WhatsApp', selected: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Import CSV/ })).toBeInTheDocument();
    expect(screen.getByText('Lists')).toBeInTheDocument();
    expect(screen.getByText('+919800000001')).toBeInTheDocument();
  });

  it('switches to Telegram via ?channel= and hides WhatsApp-only tools', async () => {
    renderPage();
    await screen.findByText('Asha');
    fireEvent.click(screen.getByRole('tab', { name: 'Telegram' }));
    expect((await screen.findAllByText('@ravi_k')).length).toBeGreaterThan(0);
    await waitFor(() => expect(location.search).toBe('?channel=telegram'));
    expect(whatsappAPI.contacts.list).toHaveBeenLastCalledWith(expect.objectContaining({ channel: 'telegram' }));
    expect(screen.getByText('Telegram user')).toBeInTheDocument();
    expect(screen.queryByText(/tg:/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Import CSV/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Lists')).not.toBeInTheDocument();
    expect(screen.queryByText('24h window')).not.toBeInTheDocument();
  });

  it('deep-links straight to the Telegram tab', async () => {
    renderPage('/admin/messaging/contacts?channel=telegram');
    expect((await screen.findAllByText('@ravi_k')).length).toBeGreaterThan(0);
    expect(screen.getByRole('tab', { name: 'Telegram', selected: true })).toBeInTheDocument();
  });
});
