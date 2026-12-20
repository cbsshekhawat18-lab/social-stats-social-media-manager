/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import PostHistory from './PostHistory';
import { diffWords } from './approvalUtils';
import ApprovalQueuePage from '../../pages/admin/ApprovalQueuePage';
import PublicCalendarSharePage from '../../pages/PublicCalendarSharePage';
import { approvalTrackerAPI, composerAPI, plannerAPI } from '../../services/api';

jest.mock('../../services/api', () => ({
  composerAPI: { posts: { approve: jest.fn(), requestChanges: jest.fn(), reject: jest.fn(), history: jest.fn() } },
  approvalTrackerAPI: { tracker: jest.fn(), exportCsv: jest.fn(), settings: jest.fn(), saveSettings: jest.fn() },
  plannerAPI: { public: { get: jest.fn(), feedback: jest.fn() } },
}));
jest.mock('../../hooks/useCalendarFeed', () => ({
  useCalendarChannels: () => ({ data: { workspaces: [{ id: 5, name: 'Maple Street Café' }], channels: [] } }),
}));
jest.mock('../../stores/appStore', () => ({ useCurrentClientId: () => null }));
jest.mock('../../components/layout/PageHeader', () => ({ title, subtitle, actions }) => (
  <div><h1>{title}</h1><p>{subtitle}</p>{actions}</div>
));
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { success: jest.fn(), error: jest.fn() } }));

const conflict = () => Object.assign(new Error('conflict'), { response: { status: 409, data: { code: 'stale_revision' } } });

const HISTORY = {
  post_id: 10,
  status: 'pending_approval',
  revision: 2,
  approval: {
    state: 'approved_outdated', requires_approval: true, approved_revision: 1, approved_by: 'Riya (manager)',
    approved_at: '2026-12-01T10:00:00Z', approved_via: 'team', self_approved: false, note: '',
  },
  revisions: [
    { number: 1, title: '', content: 'Winter menu is here', platform_overrides: {}, created_at: '2026-12-01T09:00:00Z' },
    { number: 2, title: '', content: 'Winter menu is finally here', platform_overrides: {}, created_at: '2026-12-02T09:00:00Z' },
  ],
  events: [
    { id: 1, kind: 'created', label: 'Created', actor: 'Sam', channel: 'team', revision: 1, created_at: '2026-12-01T09:00:00Z', metadata: {} },
    { id: 2, kind: 'approved', label: 'Approved', actor: 'Riya (manager)', channel: 'team', revision: 1, created_at: '2026-12-01T10:00:00Z', metadata: {} },
    { id: 3, kind: 'approval_reset', label: 'Approval reset', actor: 'Sam', channel: 'team', revision: 2, created_at: '2026-12-02T09:00:00Z', metadata: {} },
  ],
  platforms: [{ platform: 'facebook', label: 'Facebook', state: 'not_started', revision: null, url: '', error: '' }],
};

const ENTRY = {
  id: 10, title: '', text_preview: 'Winter menu is finally here', status: 'pending_approval', revision: 2,
  approval_state: 'pending', client: { id: 5, name: 'Maple Street Café' }, scheduled_at: '2026-12-24T10:00:00Z',
  published_at: null, submitted_at: '2026-12-02T09:00:00Z', submitted_by: 'Sam', waiting_hours: 3,
  approved_revision: null, created_by: 'Sam', last_decision: null, problems: [],
  platforms: [{ platform: 'facebook', label: 'Facebook', state: 'not_started', url: '' }],
};
const TRACKER = {
  counts: { waiting: 1, changes_requested: 0, approved_outdated: 0, needs_attention: 1, recently_live: 0 },
  groups: {
    waiting: [ENTRY],
    changes_requested: [],
    approved_outdated: [],
    needs_attention: [{
      ...ENTRY, id: 11, status: 'failed', approval_state: 'approved', text_preview: 'Weekend brunch',
      problems: [{ problem: 'failed', platform: 'instagram', label: 'Instagram', error: 'Token expired' }],
      platforms: [{ platform: 'instagram', label: 'Instagram', state: 'failed', url: '' }],
    }],
    recently_live: [],
  },
};

function withQuery(ui, path = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  approvalTrackerAPI.settings.mockResolvedValue({ data: { client_id: 5, requires_approval: true, can_change: true } });
});

describe('diffWords', () => {
  it('marks added and removed words', () => {
    const parts = diffWords('Winter menu is here', 'Winter menu is finally here');
    expect(parts.filter((p) => p.type === 'added').map((p) => p.text.trim())).toEqual(['finally']);
    expect(parts.some((p) => p.type === 'removed')).toBe(false);
    expect(diffWords('a b', 'a c').map((p) => p.type)).toEqual(['same', 'removed', 'added']);
  });
});

describe('PostHistory', () => {
  it('explains an approval that is out of date and shows what changed', async () => {
    composerAPI.posts.history.mockResolvedValue({ data: HISTORY });
    render(<PostHistory postId={10} platform="facebook" />);
    expect(await screen.findByText('Edited after approval')).toBeInTheDocument();
    expect(screen.getByText(/Version 1 was approved by Riya \(manager\)/)).toBeInTheDocument();
    expect(screen.getByText(/now version 2/)).toBeInTheDocument();
    const diff = screen.getByTestId('version-diff');
    expect(within(diff).getByText('finally', { exact: false }).closest('ins')).not.toBeNull();
    expect(screen.getByText('Approval reset')).toBeInTheDocument();
    expect(screen.getByText('Not sent yet')).toBeInTheDocument();
  });

  it('approves the exact version on screen and shows a warning when it changed', async () => {
    composerAPI.posts.history.mockResolvedValue({ data: HISTORY });
    composerAPI.posts.approve.mockRejectedValueOnce(conflict());
    const onChanged = jest.fn();
    render(<PostHistory postId={10} onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: /Approve version 2/ }));
    await waitFor(() => expect(composerAPI.posts.approve).toHaveBeenCalledWith(10, { revision: 2 }));
    expect(await screen.findByText('This post changed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve version 2/ })).toBeNull();
    expect(onChanged).not.toHaveBeenCalled();

    composerAPI.posts.approve.mockResolvedValueOnce({ data: {} });
    fireEvent.click(screen.getByRole('button', { name: /Load latest/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Approve version 2/ }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('sends a change request with the note', async () => {
    composerAPI.posts.history.mockResolvedValue({ data: HISTORY });
    composerAPI.posts.requestChanges.mockResolvedValue({ data: {} });
    render(<PostHistory postId={10} />);
    fireEvent.click(await screen.findByRole('button', { name: /Request changes/ }));
    fireEvent.change(screen.getByLabelText('What should change?'), { target: { value: 'Add the price' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send back' }));
    await waitFor(() => expect(composerAPI.posts.requestChanges).toHaveBeenCalledWith(10, { note: 'Add the price', revision: 2 }));
  });
});

describe('Approvals tracker page', () => {
  it('lists waiting posts and approves the listed version', async () => {
    approvalTrackerAPI.tracker.mockResolvedValue({ data: TRACKER });
    composerAPI.posts.approve.mockResolvedValue({ data: {} });
    withQuery(<ApprovalQueuePage />, '/dashboard/analytics/approvals');
    expect(await screen.findByText('Winter menu is finally here')).toBeInTheDocument();
    expect(screen.getByText(/1 waiting for approval · 1 need attention/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Approve v2/ }));
    await waitFor(() => expect(composerAPI.posts.approve).toHaveBeenCalledWith(10, { revision: 2 }));
    await waitFor(() => expect(approvalTrackerAPI.tracker).toHaveBeenCalledTimes(2));
  });

  it('shows platform problems and requires a reason to reject', async () => {
    approvalTrackerAPI.tracker.mockResolvedValue({ data: TRACKER });
    composerAPI.posts.reject.mockResolvedValue({ data: {} });
    withQuery(<ApprovalQueuePage />, '/dashboard/analytics/approvals');
    await screen.findByText('Winter menu is finally here');
    fireEvent.click(screen.getByRole('tab', { name: /Needs attention/ }));
    expect(await screen.findByText(/Instagram: Token expired/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const submit = await screen.findByRole('button', { name: 'Reject post' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Wrong offer' } });
    fireEvent.click(submit);
    await waitFor(() => expect(composerAPI.posts.reject).toHaveBeenCalledWith(11, { reason: 'Wrong offer' }));
  });

  it('turns approval off and on for the workspace', async () => {
    approvalTrackerAPI.tracker.mockResolvedValue({ data: TRACKER });
    approvalTrackerAPI.saveSettings.mockResolvedValue({
      data: { client_id: 5, requires_approval: false, can_change: true, moved_to_waiting: 0 },
    });
    withQuery(<ApprovalQueuePage />, '/dashboard/analytics/approvals');
    const toggle = await screen.findByLabelText(/Posts need approval before they publish/);
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    await waitFor(() => expect(approvalTrackerAPI.saveSettings).toHaveBeenCalledWith({ client_id: 5, requires_approval: false }));
    await waitFor(() => expect(toggle).not.toBeChecked());
  });

  it('shows the setting read-only to an agency', async () => {
    approvalTrackerAPI.tracker.mockResolvedValue({ data: TRACKER });
    approvalTrackerAPI.settings.mockResolvedValue({ data: { client_id: 5, requires_approval: true, can_change: false } });
    withQuery(<ApprovalQueuePage />, '/dashboard/analytics/approvals');
    expect(await screen.findByLabelText(/Posts need approval before they publish/)).toBeDisabled();
    expect(screen.getByText('Only the customer or an admin can change this.')).toBeInTheDocument();
  });

  it('shows an empty state for a clear list', async () => {
    approvalTrackerAPI.tracker.mockResolvedValue({ data: TRACKER });
    withQuery(<ApprovalQueuePage />, '/dashboard/analytics/approvals');
    await screen.findByText('Winter menu is finally here');
    fireEvent.click(screen.getByRole('tab', { name: /Changes requested/ }));
    expect(await screen.findByText('No posts were sent back.')).toBeInTheDocument();
  });
});

describe('Public share page', () => {
  const SHARE = {
    workspace: 'Maple Street Café', label: 'December', timezone: 'UTC', expires_at: '2027-01-31T00:00:00Z',
    allow_feedback: true, decisions: {},
    items: [{
      kind: 'post', id: 'u10-facebook', source: { type: 'unified', id: 10 }, platform: 'facebook', platform_label: 'Facebook',
      account: { name: 'Maple Street Café', avatar: '' }, status: 'scheduled', start: '2026-12-24T10:00:00+00:00',
      text_preview: 'Winter menu is finally here', thumbnail: '', revision: 2,
    }],
  };

  it('sends the version the customer saw and explains a conflict', async () => {
    window.localStorage.setItem('ss.share.name', 'Priya');
    plannerAPI.public.get.mockResolvedValue({ data: SHARE });
    plannerAPI.public.feedback.mockRejectedValueOnce(conflict());
    withQuery(
      <Routes><Route path="/share/calendar/:token" element={<PublicCalendarSharePage />} /></Routes>,
      '/share/calendar/demo-token',
    );
    expect(await screen.findByText('Version 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Approve/ }));
    await waitFor(() => expect(plannerAPI.public.feedback).toHaveBeenCalledWith('demo-token', expect.objectContaining({
      decision: 'approve', revision: 2, name: 'Priya',
    })));
    expect(await screen.findByText('This post changed')).toBeInTheDocument();

    plannerAPI.public.get.mockResolvedValue({ data: { ...SHARE, items: [{ ...SHARE.items[0], revision: 3 }] } });
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(await screen.findByText('Version 3')).toBeInTheDocument();
    expect(screen.queryByText('This post changed')).toBeNull();
    expect(screen.getByRole('button', { name: /Approve/ })).toBeInTheDocument();
  });
});
