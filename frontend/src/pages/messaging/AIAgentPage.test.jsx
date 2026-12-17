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

import AIAgentPage from './AIAgentPage';
import { aiAgentAPI } from '../../services/api';
import { useAppStore } from '../../stores/appStore';

jest.mock('../../services/api', () => ({
  aiAgentAPI: { getConfig: jest.fn(), saveConfig: jest.fn(), test: jest.fn(), stats: jest.fn() },
}));
jest.mock('../../components/layout/PageHeader', () => ({ title, actions }) => (
  <div><h1>{title}</h1>{actions}</div>
));

const CONFIG = {
  is_enabled: false, persona: '', business_name: 'Acme', tone: 'friendly', greeting: '',
  channels: [], use_knowledge: true,
  allowed_tools: ['capture_lead', 'update_contact', 'handoff_to_human', 'search_knowledge'],
  lookups: [], max_turns_per_conversation: 40, max_tool_calls_per_turn: 3, monthly_message_budget: null,
  handoff_keywords: ['human'], working_hours_only: false, business_hours: {}, model_tier: 'fast',
};
const PAYLOAD = {
  config: CONFIG, saved: false, ai_configured: true,
  knowledge: { semantic_search: false, documents: 3, indexed_documents: 0 }, tools: [],
};

function renderPage(path = '/admin/messaging/ai-agent') {
  return render(<MemoryRouter initialEntries={[path]}><AIAgentPage /></MemoryRouter>);
}

describe('AIAgentPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAppStore.setState({ currentClientId: 7 });
    aiAgentAPI.getConfig.mockResolvedValue({ data: PAYLOAD });
  });

  it('works on the client picked in the admin switcher', async () => {
    renderPage();
    await screen.findAllByRole('tab');
    expect(aiAgentAPI.getConfig).toHaveBeenCalledWith({ client_id: 7 });
  });

  it('asks an admin to pick a client when "All clients" is selected', async () => {
    useAppStore.setState({ currentClientId: null });
    renderPage();
    expect(await screen.findByText('Pick a client')).toBeInTheDocument();
    expect(aiAgentAPI.getConfig).not.toHaveBeenCalled();
  });

  it('uses the signed-in user\'s own workspace outside the admin area', async () => {
    renderPage('/dashboard/messaging/ai-agent');
    await screen.findAllByRole('tab');
    expect(aiAgentAPI.getConfig).toHaveBeenCalledWith(undefined);
  });

  it('shows the four tabs and the "flows come first" notice', async () => {
    renderPage();
    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Setup', 'Knowledge', 'Test chat', 'Performance']);
    expect(screen.getByText('Flows come first')).toBeInTheDocument();
    expect(screen.getByText('Save leads')).toBeInTheDocument();
    expect(screen.getAllByText('WhatsApp').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Telegram').length).toBeGreaterThan(0);
  });

  it('turning the agent on saves immediately', async () => {
    aiAgentAPI.saveConfig.mockResolvedValue({ data: { ...PAYLOAD, saved: true, config: { ...CONFIG, is_enabled: true } } });
    renderPage();
    fireEvent.click(await screen.findByLabelText(/Answer messages with the AI agent/));
    await waitFor(() => expect(aiAgentAPI.saveConfig).toHaveBeenCalledWith(
      expect.objectContaining({ is_enabled: true }), { client_id: 7 }));
    expect(await screen.findByText('The AI agent is on.')).toBeInTheDocument();
  });

  it('edits are saved with "Save changes" and a channel can be switched off', async () => {
    aiAgentAPI.saveConfig.mockImplementation((body) => Promise.resolve({ data: { ...PAYLOAD, config: body } }));
    renderPage();
    const save = await screen.findByRole('button', { name: /save changes/i });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Answer on Telegram'));
    fireEvent.click(screen.getByLabelText(/Live lookups/));
    fireEvent.click(save);
    await waitFor(() => expect(aiAgentAPI.saveConfig).toHaveBeenCalled());
    const body = aiAgentAPI.saveConfig.mock.calls[0][0];
    expect(body.channels).toEqual(['whatsapp']);
    expect(body.allowed_tools).toContain('lookup');
  });

  it('will not switch off the last channel', async () => {
    renderPage();
    fireEvent.click(await screen.findByLabelText('Answer on Telegram'));
    fireEvent.click(screen.getByLabelText('Answer on WhatsApp'));
    expect(await screen.findByText(/Keep at least one channel/)).toBeInTheDocument();
  });

  it('the knowledge tab shows the semantic search status', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Knowledge' }));
    expect(screen.getByText(/Semantic search:/)).toBeInTheDocument();
    expect(screen.getByText('off')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /open the knowledge base/i })).toHaveAttribute('href', '/admin/bot-knowledge');
  });

  it('the test chat shows the reply and each tool call as a card', async () => {
    aiAgentAPI.test.mockResolvedValue({ data: {
      reply: 'Saved! Our team will call you.', handoff: false,
      tool_calls: [{ tool: 'capture_lead', ok: true, dry_run: true, input: {},
        result: { dry_run: true, fields: { interest: 'cake' } } }],
    } });
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Test chat' }));
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'I want a cake' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(aiAgentAPI.test).toHaveBeenCalledWith(
      { message: 'I want a cake', channel: 'whatsapp', history: [] }, { client_id: 7 }));
    expect(await screen.findByText('Saved! Our team will call you.')).toBeInTheDocument();
    expect(screen.getByText('Would save a lead')).toBeInTheDocument();
    expect(screen.getByText('dry run')).toBeInTheDocument();
  });

  it('the performance tab shows numbers per channel', async () => {
    const row = (n) => ({ conversations: n, resolved_without_human: 1, handoffs: 0, active: 0,
      leads_captured: 2, tool_calls: 5, cost_usd: 0.5 });
    aiAgentAPI.stats.mockResolvedValue({ data: {
      by_channel: { whatsapp: row(7), telegram: row(4) }, total: row(11),
      messages_this_month: 12, monthly_message_budget: 100,
    } });
    renderPage();
    fireEvent.click(await screen.findByRole('tab', { name: 'Performance' }));
    expect(await screen.findByText(/Replies this month: 12/)).toBeInTheDocument();
    const cards = screen.getAllByText('Conversations').map((dt) => dt.parentElement);
    expect(cards.map((c) => within(c).getByRole('definition').textContent)).toEqual(['7', '4', '11']);
  });

  it('warns when AI is not configured', async () => {
    aiAgentAPI.getConfig.mockResolvedValue({ data: { ...PAYLOAD, ai_configured: false } });
    renderPage('/dashboard/messaging/ai-agent');
    expect(await screen.findByText(/AI isn't configured on this server/)).toBeInTheDocument();
  });
});
