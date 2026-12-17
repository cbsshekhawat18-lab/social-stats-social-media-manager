/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { plannerAPI } from '../services/api';
import { shiftAnchor, viewRange } from '../components/calendar/calendarUtils';

export const feedKey = (params) => ['calendar-feed', params];

function feedParams({ clientId, start, end, filters = {} }) {
  const p = { start, end };
  if (clientId) p.client_id = clientId;
  if (filters.platforms?.length) p.platforms = filters.platforms.join(',');
  if (filters.statuses?.length) p.statuses = filters.statuses.join(',');
  if (filters.tags?.length) p.tags = filters.tags.join(',');
  if (filters.createdBy) p.created_by = String(filters.createdBy);
  return p;
}

async function fetchFeed(params, signal) {
  const res = await plannerAPI.feed(params, { signal });
  return res.data;
}

/**
 * The calendar feed for the visible range. Prefetches the previous and next
 * range so paging feels instant.
 */
export function useCalendarFeed({ clientId, view, anchor, filters, enabled = true }) {
  const qc = useQueryClient();
  const range = viewRange(view === 'stats' ? 'list' : view, anchor);
  const params = feedParams({ clientId, start: range.start, end: range.end, filters });
  const query = useQuery({
    queryKey: feedKey(params),
    queryFn: ({ signal }) => fetchFeed(params, signal),
    enabled,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });

  const paramsKey = JSON.stringify(params);
  useEffect(() => {
    if (!enabled) return;
    [-1, 1].forEach((dir) => {
      const r = viewRange(view === 'stats' ? 'list' : view, shiftAnchor(view, anchor, dir));
      const p = feedParams({ clientId, start: r.start, end: r.end, filters });
      qc.prefetchQuery({ queryKey: feedKey(p), queryFn: ({ signal }) => fetchFeed(p, signal), staleTime: 30_000 });
    });
  }, [paramsKey, enabled]); // eslint-disable-line

  return { ...query, params, range, queryKey: feedKey(params) };
}

export function useCalendarChannels(clientId) {
  return useQuery({
    queryKey: ['calendar-channels', clientId || null],
    queryFn: async () => (await plannerAPI.channels(clientId ? { client_id: clientId } : undefined)).data,
    staleTime: 5 * 60_000,
  });
}

export function useCalendarBacklog(clientId) {
  return useQuery({
    queryKey: ['calendar-backlog', clientId || null],
    queryFn: async () => (await plannerAPI.backlog(clientId ? { client_id: clientId } : undefined)).data,
    staleTime: 60_000,
  });
}

/** AI on/off state for a workspace. Disabled (all AI hidden) without one. */
export function useCalendarAI(clientId) {
  const query = useQuery({
    queryKey: ['calendar-ai', clientId || null],
    queryFn: async () => (await plannerAPI.ai.settings({ client_id: clientId })).data,
    enabled: !!clientId,
    staleTime: 60_000,
    retry: false,
  });
  const state = query.data || null;
  return { ...query, state, enabled: !!(clientId && state?.enabled) };
}
