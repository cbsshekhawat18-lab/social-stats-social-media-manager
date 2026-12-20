/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import CalendarPage from './CalendarPage';
import PlanWeekModal from '../components/calendar/PlanWeekModal';
import { calendarAPI, composerAPI, plannerAPI } from '../services/api';
import { addDays, todayKey } from '../components/calendar/calendarUtils';

jest.mock('../services/api', () => ({
  plannerAPI: {
    feed: jest.fn(), channels: jest.fn(), backlog: jest.fn(), bestTimes: jest.fn(), nextSlot: jest.fn(), findGaps: jest.fn(),
    shareLinks: { list: jest.fn(), create: jest.fn(), revoke: jest.fn() },
    comments: { list: jest.fn(), add: jest.fn(), remove: jest.fn() },
    ai: { settings: jest.fn(), saveSettings: jest.fn(), assist: jest.fn(), autocomplete: jest.fn(), planWeek: jest.fn(), addDrafts: jest.fn() },
  },
  composerAPI: { posts: { reschedule: jest.fn(), get: jest.fn(), create: jest.fn(), schedule: jest.fn(), delete: jest.fn() } },
  calendarAPI: { reschedule: jest.fn(), getPost: jest.fn(), deletePost: jest.fn() },
}));
jest.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 1, role: 'client', client_id: 5 } }) }));
jest.mock('../hooks/useCalendar', () => ({
  useCalendarPosts: () => ({ postsByDate: {} }), useCalendarStats: () => ({ stats: null }),
}));
jest.mock('../components/layout/PageHeader', () => ({ title, actions }) => <div><h1>{title}</h1>{actions}</div>);

let dnd = null;
jest.mock('@dnd-kit/core', () => {
  const actual = jest.requireActual('@dnd-kit/core');
  return {
    ...actual,
    DndContext: (props) => { dnd = props; return <actual.DndContext {...props} />; },
  };
});

const TZ = 'UTC';
const today = todayKey(TZ);
const tomorrow = addDays(today, 1);
const at = (key, h) => `${key}T${String(h).padStart(2, '0')}:00:00+00:00`;

const POST = {
  kind: 'post', id: 'u10-facebook', source: { type: 'unified', id: 10 }, client: { id: 5, name: 'Acme' },
  platform: 'facebook', platform_label: 'Facebook', platforms: ['facebook'],
  account: { name: 'Acme Page', avatar: '', connected: true }, status: 'scheduled', raw_status: 'scheduled',
  scheduled_at: at(tomorrow, 10), published_at: null, start: at(tomorrow, 10), title: '', text_preview: 'Winter menu is here',
  thumbnail: '', media_type: 'text', tags: [], created_by: { id: 1, name: 'Me' }, ai_assisted: false, is_recurring: false,
  comment_count: 0, post_url: '', error: '', can_edit: true, can_drag: true, can_retry: false, metrics: null,
};
const FEED = {
  start: '', end: '', timezone: TZ, client_id: 5, statuses: [], slots: [], truncated: false,
  counts: { scheduled: 1 }, items: [POST],
};
const CHANNELS = {
  workspaces: [{ id: 5, name: 'Acme', timezone: TZ, logo: '' }],
  channels: [
    { key: '5:facebook', client_id: 5, platform: 'facebook', platform_label: 'Facebook', name: 'Acme Page', avatar: '' },
    { key: '5:instagram', client_id: 5, platform: 'instagram', platform_label: 'Instagram', name: 'Acme IG', avatar: '' },
  ],
};
const AI_ON = { configured: true, workspace_enabled: true, show_ai_suggestions: true, ai_autocomplete: false,
  enabled: true, autocomplete_enabled: false, quota: { limit: 100, used: 1, remaining: 99 } };

function renderPage(props = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/dashboard/analytics/calendar']}><CalendarPage {...props} /></MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
  plannerAPI.feed.mockResolvedValue({ data: FEED });
  plannerAPI.channels.mockResolvedValue({ data: CHANNELS });
  plannerAPI.backlog.mockResolvedValue({ data: { items: [] } });
  plannerAPI.bestTimes.mockResolvedValue({ data: { source: 'industry', times: [] } });
  plannerAPI.ai.settings.mockResolvedValue({ data: { ...AI_ON, enabled: false, configured: false } });
});

describe('CalendarPage', () => {
  it('switches views and remembers the last one', async () => {
    // Put the post on today: "tomorrow" is next week when today is the last day of the week.
    const todayPost = { ...POST, scheduled_at: at(today, 10), start: at(today, 10) };
    plannerAPI.feed.mockResolvedValue({ data: { ...FEED, items: [todayPost] } });
    const { unmount } = renderPage();
    await screen.findByText('Winter menu is here');
    fireEvent.click(screen.getByRole('button', { name: 'Week' }));
    expect(screen.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true');
    expect(window.localStorage.getItem('ss.calendar.view.1')).toBe('week');
    unmount();
    renderPage();
    await screen.findByText('Winter menu is here');
    expect(screen.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(window, { key: 'l' });
    expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('drag and drop calls reschedule, and Undo moves it back', async () => {
    composerAPI.posts.reschedule.mockResolvedValue({ data: {} });
    renderPage();
    await screen.findByText('Winter menu is here');
    const target = addDays(today, 3);
    await act(async () => {
      dnd.onDragEnd({ active: { data: { current: { item: POST } } }, over: { data: { current: { dayKey: target, h: 14, mi: 15 } } } });
    });
    expect(composerAPI.posts.reschedule).toHaveBeenCalledWith(10, new Date(`${target}T14:15:00Z`).toISOString());
    const undo = await screen.findByRole('button', { name: 'Undo' });
    await act(async () => { fireEvent.click(undo); });
    expect(composerAPI.posts.reschedule).toHaveBeenLastCalledWith(10, new Date(POST.scheduled_at).toISOString());
  });

  it('rolls back and shows an alert when the server refuses the move', async () => {
    composerAPI.posts.reschedule.mockRejectedValue({ response: { data: { detail: 'A published post can\'t be moved.' } } });
    renderPage();
    await screen.findByText('Winter menu is here');
    await act(async () => {
      dnd.onDragEnd({ active: { data: { current: { item: POST } } }, over: { data: { current: { dayKey: addDays(today, 4) } } } });
    });
    expect(await screen.findByText("A published post can't be moved.")).toBeInTheDocument();
    expect(screen.getByTestId(`day-${tomorrow}`)).toHaveTextContent('Winter menu is here');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('only draggable cards get drag attributes (published cards stay clickable)', async () => {
    const published = { ...POST, id: 'u11-facebook', source: { type: 'unified', id: 11 }, status: 'published',
      text_preview: 'Already out', can_drag: false };
    plannerAPI.feed.mockResolvedValue({ data: { ...FEED, items: [POST, published] } });
    renderPage();
    await screen.findByText('Already out');
    expect(screen.getByTestId('post-card-u11-facebook')).not.toHaveAttribute('aria-disabled');
    expect(screen.getByTestId('post-card-u10-facebook')).toHaveAttribute('aria-roledescription');
  });

  it('an agency on its own workspace can still pick another customer', async () => {
    plannerAPI.channels.mockResolvedValue({ data: { ...CHANNELS, workspaces: [
      ...CHANNELS.workspaces, { id: 7, name: 'Northwind', timezone: TZ, logo: '' }] } });
    renderPage({ clientId: 5 });
    await screen.findByText('Winter menu is here');
    expect(await screen.findByLabelText('Customer')).toBeInTheDocument();
    expect(plannerAPI.feed).toHaveBeenCalledWith(expect.objectContaining({ client_id: 5 }), expect.anything());
  });

  it('refuses a drop on a past time without calling the server', async () => {
    renderPage();
    await screen.findByText('Winter menu is here');
    await act(async () => {
      dnd.onDragEnd({ active: { data: { current: { item: POST } } }, over: { data: { current: { dayKey: addDays(today, -2), h: 9, mi: 0 } } } });
    });
    expect(composerAPI.posts.reschedule).not.toHaveBeenCalled();
    expect(screen.getByText(/already passed/)).toBeInTheDocument();
  });

  it('clicking an empty day opens the composer prefilled with that date', async () => {
    renderPage();
    await screen.findByText('Winter menu is here');
    const day = addDays(today, 2);
    fireEvent.click(within(screen.getByTestId(`day-${day}`)).getByRole('button', { name: /New post on/ }));
    const when = await screen.findByLabelText(/Date and time/);
    expect(when.value).toBe(`${day}T09:00`);
  });

  it('prefills the channel when exactly one platform is filtered', async () => {
    renderPage();
    await screen.findByText('Winter menu is here');
    fireEvent.click(screen.getByRole('button', { name: 'Instagram' }));
    await waitFor(() => expect(plannerAPI.feed).toHaveBeenLastCalledWith(
      expect.objectContaining({ platforms: 'instagram' }), expect.anything(),
    ));
    fireEvent.click(within(screen.getByTestId(`day-${addDays(today, 2)}`)).getByRole('button', { name: /New post on/ }));
    const group = await screen.findByRole('group', { name: 'Channels' });
    expect(within(group).getByRole('button', { name: /Instagram/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('the sidebar hides a channel and filters by status', async () => {
    renderPage();
    await screen.findByText('Winter menu is here');
    fireEvent.click(screen.getByRole('button', { name: 'Hide Acme Page (Facebook)' }));
    expect(screen.queryByText('Winter menu is here')).not.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem('ss.calendar.hidden.1'))).toEqual(['5:facebook']);
    fireEvent.click(screen.getByRole('button', { name: /^Failed$/ }));
    await waitFor(() => expect(plannerAPI.feed).toHaveBeenLastCalledWith(
      expect.objectContaining({ statuses: 'failed' }), expect.anything(),
    ));
  });

  it('hides every AI button when AI is off', async () => {
    renderPage();
    await screen.findByText('Winter menu is here');
    await waitFor(() => expect(plannerAPI.ai.settings).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'AI' })).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId(`day-${addDays(today, 2)}`)).getByRole('button', { name: /New post on/ }));
    await screen.findByLabelText(/Date and time/);
    expect(screen.queryByRole('button', { name: 'AI' })).not.toBeInTheDocument();
  });

  it('shows the AI button when AI is on', async () => {
    plannerAPI.ai.settings.mockResolvedValue({ data: AI_ON });
    renderPage();
    expect(await screen.findByRole('button', { name: 'AI' })).toBeInTheDocument();
  });
});

describe('PlanWeekModal', () => {
  it('adds only the ticked ideas, as drafts', async () => {
    const ideas = [
      { key: 0, title: 'One', text: 'First idea', platform: 'facebook', why: '', scheduled_at: at(tomorrow, 9) },
      { key: 1, title: 'Two', text: 'Second idea', platform: 'facebook', why: '', scheduled_at: at(tomorrow, 12) },
      { key: 2, title: 'Three', text: 'Third idea', platform: 'facebook', why: '', scheduled_at: at(tomorrow, 15) },
    ];
    plannerAPI.ai.planWeek.mockResolvedValue({ data: { ideas, timezone: TZ } });
    plannerAPI.ai.addDrafts.mockResolvedValue({ data: { created: [1, 3], status: 'draft' } });
    const onAdded = jest.fn();
    render(<PlanWeekModal open onClose={() => {}} clientId={5} channels={CHANNELS.channels} tz={TZ} onAdded={onAdded} />);
    fireEvent.change(screen.getByLabelText('What is this week about?'), { target: { value: 'Launch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suggest posts' }));
    await screen.findByText('Second idea');
    fireEvent.click(screen.getByRole('checkbox', { name: /Two/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 as drafts' }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith([1, 3]));
    const sent = plannerAPI.ai.addDrafts.mock.calls[0][0];
    expect(sent.ideas.map((i) => i.title)).toEqual(['One', 'Three']);
    expect(sent.client_id).toBe(5);
  });
});
