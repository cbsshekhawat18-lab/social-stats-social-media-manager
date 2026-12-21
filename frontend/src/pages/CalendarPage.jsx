/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * Content calendar — one place for every post: composer posts (one card per
 * channel), older calendar entries, notes and repeating posts. Day, Week,
 * Month and List views, drag and drop (mouse, touch and keyboard), a channel
 * sidebar with filters, customer share links and optional AI helpers.
 * See docs/CALENDAR.md.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor,
  pointerWithin, rectIntersection, useSensor, useSensors,
} from '@dnd-kit/core';
import { useSwipeable } from 'react-swipeable';
import { CalendarDays, Plug, Plus, Search, Share2, SlidersHorizontal, Sparkles } from 'lucide-react';

import { useAuth } from '../hooks/useAuth';
import { useCurrentClientId } from '../stores/appStore';
import { useCalendarPosts, useCalendarStats } from '../hooks/useCalendar';
import {
  useCalendarAI, useCalendarBacklog, useCalendarChannels, useCalendarFeed,
} from '../hooks/useCalendarFeed';
import { calendarAPI, composerAPI, plannerAPI } from '../services/api';
import PageContainer from '../components/layout/PageContainer';
import PageHeader from '../components/layout/PageHeader';
import Alert from '../components/ui/Alert';
import Button from '../components/ui/Button';
import Drawer from '../components/ui/Drawer';
import EmptyState from '../components/ui/EmptyState';
import Modal from '../components/ui/Modal';
import Skeleton from '../components/ui/Skeleton';
import toast from '../components/ui/toast';
import CalendarStats from '../components/calendar/CalendarStats';
import PostFormDrawer from '../components/calendar/PostFormDrawer';
import AgendaView from '../components/calendar/AgendaView';
import BacklogPanel from '../components/calendar/BacklogPanel';
import CalendarToolbar from '../components/calendar/CalendarToolbar';
import ChannelSidebar from '../components/calendar/ChannelSidebar';
import ComposerDrawer, { useIsMobile } from '../components/calendar/ComposerDrawer';
import MonthView from '../components/calendar/MonthView';
import PlanWeekModal from '../components/calendar/PlanWeekModal';
import PostActionsSheet from '../components/calendar/PostActionsSheet';
import PostCard, { cardLabel } from '../components/calendar/PostCard';
import PostDetailDrawer from '../components/calendar/PostDetailDrawer';
import ShareLinkModal from '../components/calendar/ShareLinkModal';
import StatusPill from '../components/calendar/StatusPill';
import TimeGridView from '../components/calendar/TimeGridView';
import {
  SLOT_HEIGHT, STATUS_KEYS, VIEWS, addDays, apiError, dateToWall, fmtDayTime, keyLabel, loadHiddenChannels,
  loadView, saveHiddenChannels, saveView, shiftAnchor, sourceKey, titleFor, todayKey, viewRange, wallToDate,
  groupByDay,
} from '../components/calendar/calendarUtils';
import '../components/calendar/calendar.css';

const BROWSER_TZ = (() => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
})();
const EMPTY_FILTERS = { statuses: [], platforms: [], tags: [], createdBy: null };

function isTyping(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function describeDrop(over, tz) {
  const d = over?.data?.current;
  if (!d) return 'no drop area';
  const day = keyLabel(d.dayKey, { weekday: 'long', day: 'numeric', month: 'long' });
  if (d.h === undefined) return day;
  return `${day} at ${String(d.h).padStart(2, '0')}:${String(d.mi).padStart(2, '0')}`;
}

export default function CalendarPage({ clientId: propClientId }) {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const switcherClientId = useCurrentClientId();
  const mobile = useIsMobile();
  const isAdminArea = location.pathname.startsWith('/admin');
  const base = isAdminArea ? '/admin/analytics' : '/dashboard/analytics';
  const userId = user?.id;

  // ── Workspace ──────────────────────────────────────────────────────────
  const urlClient = Number(searchParams.get('client')) || null;
  const [clientId, setClientId] = useState(
    // A ?client= pick wins; the page's own workspace is only the default, so an
    // agency can still switch to the customers it manages.
    urlClient || propClientId || (isAdminArea ? switcherClientId : null) || null,
  );
  useEffect(() => {
    if (propClientId && !urlClient) setClientId(propClientId);
  }, [propClientId]); // eslint-disable-line
  useEffect(() => {
    if (isAdminArea && !propClientId && !urlClient) setClientId(switcherClientId || null);
  }, [switcherClientId]); // eslint-disable-line

  const channelsQ = useCalendarChannels(null);
  const workspaces = useMemo(() => channelsQ.data?.workspaces || [], [channelsQ.data]);
  const allChannels = useMemo(() => channelsQ.data?.channels || [], [channelsQ.data]);
  const effectiveClientId = clientId || (workspaces.length === 1 ? workspaces[0].id : null);
  const workspace = workspaces.find((w) => w.id === effectiveClientId);
  const channels = useMemo(
    () => (effectiveClientId ? allChannels.filter((c) => c.client_id === effectiveClientId) : allChannels),
    [allChannels, effectiveClientId],
  );

  const pickClient = (id) => {
    setClientId(id);
    const next = new URLSearchParams(searchParams);
    if (id) next.set('client', String(id)); else next.delete('client');
    setSearchParams(next, { replace: true });
  };

  // ── View + date ────────────────────────────────────────────────────────
  const urlView = searchParams.get('view');
  const [view, setViewState] = useState(() => (
    VIEWS.includes(urlView) ? urlView : loadView(userId, mobile ? 'list' : 'month')
  ));
  const setView = useCallback((v) => {
    setViewState(v);
    saveView(userId, v);
    const next = new URLSearchParams(searchParams);
    next.set('view', v);
    setSearchParams(next, { replace: true });
  }, [userId, searchParams, setSearchParams]);

  const [tzGuess, setTzGuess] = useState(BROWSER_TZ);
  const tz = workspace?.timezone || tzGuess;
  const today = todayKey(tz);
  const [anchor, setAnchor] = useState(() => todayKey(BROWSER_TZ));
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  // ── Filters ────────────────────────────────────────────────────────────
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [hidden, setHidden] = useState(() => loadHiddenChannels(userId));
  const toggleChannel = (key) => setHidden((h) => {
    const next = h.includes(key) ? h.filter((k) => k !== key) : [...h, key];
    saveHiddenChannels(userId, next);
    return next;
  });
  const [collapsed, setCollapsed] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // ── Data ───────────────────────────────────────────────────────────────
  const feedQ = useCalendarFeed({ clientId: effectiveClientId, view, anchor, filters });
  const feed = feedQ.data;
  useEffect(() => { if (feed?.timezone && !workspace) setTzGuess(feed.timezone); }, [feed?.timezone, workspace]);
  const items = useMemo(
    () => (feed?.items || []).filter((i) => i.kind === 'note' || !hidden.includes(`${i.client?.id}:${i.platform}`)),
    [feed, hidden],
  );
  const itemsByDay = useMemo(() => groupByDay(items, tz), [items, tz]);
  const postCount = items.filter((i) => i.kind !== 'note').length;
  const creators = useMemo(() => {
    const m = new Map();
    (feed?.items || []).forEach((i) => { if (i.created_by?.id) m.set(i.created_by.id, i.created_by.name || `User ${i.created_by.id}`); });
    return [...m.entries()].map(([id, name]) => ({ id, name }));
  }, [feed]);
  const backlogQ = useCalendarBacklog(effectiveClientId);
  const aiQ = useCalendarAI(effectiveClientId);
  const ai = aiQ.state;

  // Legacy Stats view (unchanged component).
  const [statsY, statsM] = anchor.split('-').map(Number);
  const statsClient = view === 'stats' ? effectiveClientId : null;
  const { stats } = useCalendarStats(statsClient, statsM, statsY);
  const { postsByDate } = useCalendarPosts(statsClient, statsM, statsY, '');

  const refresh = useCallback(() => {
    qc.invalidateQueries({ queryKey: ['calendar-feed'] });
    qc.invalidateQueries({ queryKey: ['calendar-backlog'] });
  }, [qc]);

  // ── UI state ───────────────────────────────────────────────────────────
  const [error, setError] = useState('');
  const [undo, setUndo] = useState(null);
  const [composer, setComposer] = useState({ open: false, prefill: {} });
  const [detail, setDetail] = useState({ item: null, tab: 'preview' });
  const [menu, setMenu] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [share, setShare] = useState({ open: false, post: null });
  const [plan, setPlan] = useState({ open: false, dates: [] });
  const [gaps, setGaps] = useState(null);
  const [aiMenu, setAiMenu] = useState(false);
  const [legacy, setLegacy] = useState(null);
  const [activeDrag, setActiveDrag] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const undoTimer = useRef(null);

  const showUndo = (u) => {
    clearTimeout(undoTimer.current);
    setUndo(u);
    undoTimer.current = setTimeout(() => setUndo(null), 8000);
  };
  useEffect(() => () => clearTimeout(undoTimer.current), []);

  // ── Navigation ─────────────────────────────────────────────────────────
  const goToday = useCallback(() => setAnchor(today), [today]);
  const go = useCallback((dir) => setAnchor((a) => shiftAnchor(view === 'stats' ? 'month' : view, a, dir)), [view]);

  const dialogOpen = composer.open || !!detail.item || !!menu || !!confirm || share.open || plan.open || filtersOpen || !!legacy;
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || dialogOpen || activeDrag) return;
      if (e.target?.closest?.('[role="dialog"]')) return;
      const k = e.key.toLowerCase();
      if (k === 't') { e.preventDefault(); goToday(); } else if (k === 'd') setView('day');
      else if (k === 'w') setView('week');
      else if (k === 'm') setView('month');
      else if (k === 'l') setView('list');
      else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialogOpen, activeDrag, goToday, go, setView]);

  const swipe = useSwipeable({ onSwipedLeft: () => go(1), onSwipedRight: () => go(-1), delta: 60, preventScrollOnSwipe: false });

  // ── Moving posts ───────────────────────────────────────────────────────
  const callMove = (source, iso) => (source.type === 'unified'
    ? composerAPI.posts.reschedule(source.id, iso)
    : calendarAPI.reschedule(source.id, { scheduled_at: iso }));

  const moveItem = useCallback(async (item, target, { allowUndo = true } = {}) => {
    const iso = target.toISOString();
    const key = feedQ.queryKey;
    const snapshot = qc.getQueryData(key);
    const sk = sourceKey(item);
    qc.setQueryData(key, (old) => (old ? {
      ...old,
      items: old.items.map((i) => (i.kind !== 'occurrence' && sourceKey(i) === sk ? { ...i, start: iso, scheduled_at: iso } : i)),
    } : old));
    setError('');
    try {
      await callMove(item.source, iso);
      const prev = item.scheduled_at || item.start;
      if (allowUndo) {
        const canUndo = prev && new Date(prev) > new Date();
        showUndo({
          message: `Moved to ${fmtDayTime(target, tz)}`,
          revert: canUndo ? () => moveItem({ ...item, start: iso, scheduled_at: iso }, new Date(prev), { allowUndo: false }) : null,
        });
      } else {
        setUndo(null);
      }
      qc.invalidateQueries({ queryKey: ['calendar-feed'] });
    } catch (err) {
      qc.setQueryData(key, snapshot);
      setError(apiError(err, 'The post could not be moved.'));
    }
  }, [feedQ.queryKey, qc, tz]); // eslint-disable-line

  const scheduleIdea = async (idea, target) => {
    setError('');
    try {
      await callMove(idea.source, target.toISOString());
      showUndo({ message: `Planned for ${fmtDayTime(target, tz)}`, revert: null });
      refresh();
    } catch (err) {
      setError(apiError(err, 'The idea could not be planned.'));
    }
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor, {
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] },
      coordinateGetter: (event, { currentCoordinates: c }) => {
        const cell = document.querySelector('.cal-daycell') || document.querySelector('.cal-time__col');
        const w = cell?.getBoundingClientRect().width || 40;
        const h = document.querySelector('.cal-daycell') ? (cell?.getBoundingClientRect().height || 40) : SLOT_HEIGHT;
        switch (event.code) {
          case 'ArrowRight': return { ...c, x: c.x + w };
          case 'ArrowLeft': return { ...c, x: c.x - w };
          case 'ArrowDown': return { ...c, y: c.y + h };
          case 'ArrowUp': return { ...c, y: c.y - h };
          default: return undefined;
        }
      },
    }),
  );
  const collision = useCallback((args) => {
    const hits = pointerWithin(args);
    return hits.length ? hits : rectIntersection(args);
  }, []);

  const onDragEnd = ({ active, over }) => {
    setActiveDrag(null);
    if (!over) return;
    const d = over.data.current;
    const item = active.data.current?.item;
    const idea = active.data.current?.idea;
    let target;
    if (d.h !== undefined) target = wallToDate(d.dayKey, d.h, d.mi, tz);
    else {
      const w = item?.start ? dateToWall(new Date(item.start), tz) : null;
      target = wallToDate(d.dayKey, w ? w.h : 9, w ? w.mi : 0, tz);
    }
    if (item?.start && Math.abs(new Date(item.start) - target) < 60_000) return;
    if (target <= new Date()) {
      setError('That time has already passed. Drop the post on a time in the future.');
      return;
    }
    if (item) moveItem(item, target);
    else if (idea) scheduleIdea(idea, target);
  };

  const announcements = {
    onDragStart: ({ active }) => {
      const it = active.data.current?.item;
      return `Picked up ${it ? cardLabel(it, tz) : 'idea'}. Use the arrow keys to move, Space to drop, Escape to cancel.`;
    },
    onDragOver: ({ over }) => (over ? `Over ${describeDrop(over, tz)}.` : 'Not over a time slot.'),
    onDragEnd: ({ over }) => (over ? `Dropped on ${describeDrop(over, tz)}.` : 'Dropped. Nothing moved.'),
    onDragCancel: () => 'Moving cancelled. Nothing changed.',
  };

  // ── Creating posts ─────────────────────────────────────────────────────
  const singlePlatform = () => {
    if (filters.platforms.length === 1) return filters.platforms[0];
    const visible = channels.filter((c) => !hidden.includes(c.key));
    return visible.length === 1 ? visible[0].platform : undefined;
  };
  const openComposer = (prefill = {}) => setComposer({ open: true, prefill });
  const onCreate = (dayKey, h, mi, platform) => {
    let hh = h; let mm = mi;
    if (hh === null || hh === undefined) {
      if (dayKey === today) { const w = dateToWall(new Date(), tz); hh = Math.min(23, w.h + 1); mm = 0; } else { hh = 9; mm = 0; }
    }
    const at = wallToDate(dayKey, hh, mm, tz);
    if (at <= new Date()) return;
    openComposer({ scheduledAt: at.toISOString(), platform: platform || singlePlatform() });
  };

  // ── Post actions ───────────────────────────────────────────────────────
  const loadFull = async (item) => {
    if (item.source.type === 'unified') {
      const { data } = await composerAPI.posts.get(item.source.id);
      return { text: data.content, title: data.title, platforms: data.target_platforms, tags: data.tags || [],
        mediaUrl: (data.media_urls || []).find((u) => /^https?:/.test(u)) || '' };
    }
    const { data } = await calendarAPI.getPost(item.source.id);
    return { text: [data.caption, data.hashtags].filter(Boolean).join('\n\n'), title: data.title,
      platforms: [data.platform], tags: data.tags || [], mediaUrl: data.media_url || '', raw: data };
  };

  const onAction = async (action, item) => {
    setError('');
    try {
      if (action === 'menu') setMenu(item);
      else if (['preview', 'stats', 'comments'].includes(action)) setDetail({ item, tab: action });
      else if (action === 'share') setShare({ open: true, post: item.kind === 'post' ? item : null });
      else if (action === 'delete') setConfirm({ items: [item] });
      else if (action === 'duplicate') {
        const full = await loadFull(item);
        setDetail({ item: null, tab: 'preview' });
        openComposer({ ...full, clientId: item.client?.id, heading: 'Duplicate post' });
      } else if (action === 'edit') {
        if (item.source.type === 'unified') navigate(`${base}/composer/${item.source.id}`);
        else {
          const full = await loadFull(item);
          setDetail({ item: null, tab: 'preview' });
          setLegacy(full.raw);
        }
      } else if (action === 'retry') {
        const r = await composerAPI.posts.publishNow(item.source.id);
        toast.success(r.data?.status === 'pending_approval' ? 'Sent for approval' : 'Retrying only the failed platforms — check back in a minute');
        refresh();
      }
    } catch (err) {
      setError(apiError(err, 'That did not work. Please try again.'));
    }
  };

  const deleteItems = async (list) => {
    const seen = new Set();
    let failed = 0;
    for (const it of list) {
      const k = sourceKey(it);
      if (seen.has(k)) continue;
      seen.add(k);
      try {
        if (it.source.type === 'unified') await composerAPI.posts.delete(it.source.id);
        else await calendarAPI.deletePost(it.source.id);
      } catch { failed += 1; }
    }
    setConfirm(null);
    setDetail({ item: null, tab: 'preview' });
    if (failed) setError(`${failed} post${failed === 1 ? '' : 's'} could not be deleted (published posts can't be deleted here).`);
    else toast.success(seen.size === 1 ? 'Post deleted' : `${seen.size} posts deleted`);
    refresh();
  };

  const onBulk = async (action, list, arg) => {
    if (action === 'delete') { setConfirm({ items: list }); return false; }
    setBulkBusy(true); setError('');
    let done = 0; let skipped = 0;
    for (const it of list) {
      try {
        if (action === 'shift') {
          if (!it.can_drag || !it.start) { skipped += 1; continue; }
          const w = dateToWall(new Date(it.start), tz);
          const target = wallToDate(addDays(w.key, arg), w.h, w.mi, tz);
          if (target <= new Date()) { skipped += 1; continue; }
          await callMove(it.source, target.toISOString());
        } else if (action === 'duplicate') {
          if (it.source.type === 'unified') await composerAPI.posts.duplicate(it.source.id);
          else {
            const { data } = await calendarAPI.getPost(it.source.id);
            await calendarAPI.createPost({
              client: data.client, platform: data.platform, post_type: data.post_type, status: 'draft',
              title: data.title, caption: data.caption, hashtags: data.hashtags, media_url: data.media_url, tags: data.tags || [],
            });
          }
        } else if (action === 'tag') {
          if (it.source.type === 'unified') await composerAPI.posts.update(it.source.id, { tags: [arg] });
          else await calendarAPI.patchPost(it.source.id, { tags: [arg] });
        }
        done += 1;
      } catch { skipped += 1; }
    }
    setBulkBusy(false);
    refresh();
    const verb = { shift: 'Moved', duplicate: 'Duplicated', tag: 'Tagged' }[action];
    if (skipped) setError(`${verb} ${done}. Skipped ${skipped} (published, in the past, or not allowed).`);
    else toast.success(`${verb} ${done} post${done === 1 ? '' : 's'}`);
    return true;
  };

  // ── AI helpers ─────────────────────────────────────────────────────────
  const findGaps = async () => {
    setAiMenu(false); setError('');
    const r = viewRange(view === 'stats' ? 'month' : view, anchor);
    const start = r.start < today ? today : r.start;
    if (start > r.end) { setError('This range is in the past. Move forward to find gaps.'); return; }
    try {
      const res = await plannerAPI.findGaps({ client_id: effectiveClientId, start, end: r.end });
      setGaps(res.data.gaps.filter((g) => g.empty).map((g) => g.date));
    } catch (err) {
      setError(apiError(err, 'Could not look for gaps.'));
    }
  };
  const gapSet = useMemo(() => new Set(gaps || []), [gaps]);
  const saveAI = async (patch) => {
    try {
      const r = await plannerAPI.ai.saveSettings(patch, { client_id: effectiveClientId });
      qc.setQueryData(['calendar-ai', effectiveClientId], r.data);
    } catch (err) {
      setError(apiError(err, 'Could not save the AI setting.'));
    }
  };
  const canChangeWorkspaceAI = ['superadmin', 'staff'].includes(user?.role)
    || (user?.role === 'client' && user?.client_id === effectiveClientId);

  // ── Render ─────────────────────────────────────────────────────────────
  const range = viewRange(view === 'stats' ? 'list' : view, anchor);
  const loading = feedQ.isLoading && !feed;
  const noChannels = channelsQ.isSuccess && allChannels.length === 0;
  const showCustomer = workspaces.length > 1;
  const activeFilters = filters.statuses.length + filters.platforms.length + filters.tags.length + (filters.createdBy ? 1 : 0);

  const sidebar = (
    <ChannelSidebar
      workspaces={workspaces} clientId={clientId} onClient={pickClient} showCustomer={showCustomer}
      channels={channels} hidden={hidden} onToggleChannel={toggleChannel}
      filters={filters} onFilters={setFilters} creators={creators}
      ai={effectiveClientId ? ai : null} onAISettings={saveAI} canChangeWorkspaceAI={canChangeWorkspaceAI}
      collapsed={!mobile && collapsed} onCollapse={mobile ? undefined : setCollapsed}
    >
      <BacklogPanel items={backlogQ.data?.items || []} loading={backlogQ.isLoading} draggable={!mobile}
        onOpen={async (idea) => {
          try {
            const full = await loadFull({ source: idea.source });
            openComposer({ ...full, clientId: idea.client?.id, heading: 'Plan this idea' });
          } catch (err) { setError(apiError(err)); }
        }} />
    </ChannelSidebar>
  );

  const days = view === 'day' ? [anchor] : view === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(range.start, i)) : [];
  const dragItem = activeDrag?.item;

  return (
    <PageContainer width="full">
      <PageHeader
        title="Content Calendar"
        subtitle="Plan, move and review every post in one place."
        actions={(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {mobile && (
              <Button variant="secondary" size="sm" icon={SlidersHorizontal} onClick={() => setFiltersOpen(true)}>
                Filters{activeFilters ? ` (${activeFilters})` : ''}
              </Button>
            )}
            <Button size="sm" icon={Plus} onClick={() => onCreate(anchor < today ? today : anchor, null, null)}>New post</Button>
          </div>
        )}
      />
      <DndContext sensors={sensors} collisionDetection={collision} accessibility={{ announcements }}
        onDragStart={({ active }) => setActiveDrag(active.data.current || {})}
        onDragCancel={() => setActiveDrag(null)} onDragEnd={onDragEnd}>
        <div className={`cal-shell${!mobile && collapsed ? ' cal-shell--collapsed' : ''}`}>
          <div className="cal-main">
            <CalendarToolbar
              view={view} onView={setView} title={titleFor(view === 'stats' ? 'month' : view, anchor)} anchor={anchor}
              onPickDate={setAnchor} onToday={goToday} onPrev={() => go(-1)} onNext={() => go(1)} timezone={tz}
            >
              {aiQ.enabled && (
                <div style={{ position: 'relative' }}>
                  <Button variant="secondary" size="sm" icon={Sparkles} aria-haspopup="menu" aria-expanded={aiMenu}
                    onClick={() => setAiMenu((v) => !v)}>AI</Button>
                  {aiMenu && (
                    <div role="menu" style={{ position: 'absolute', right: 0, top: 36, zIndex: 'var(--z-popover)', background: 'var(--surface-elevated)',
                      border: '1px solid var(--border-default)', borderRadius: 'var(--radius-md)', boxShadow: 'var(--shadow-lg)', minWidth: 200, padding: 4 }}>
                      <button type="button" role="menuitem" className="cal-chip" style={{ width: '100%', border: 0, borderRadius: 'var(--radius-sm)', padding: 8 }}
                        onClick={() => { setAiMenu(false); setPlan({ open: true, dates: [] }); }}>
                        <Sparkles size={13} aria-hidden="true" /> Plan my week
                      </button>
                      <button type="button" role="menuitem" className="cal-chip" style={{ width: '100%', border: 0, borderRadius: 'var(--radius-sm)', padding: 8 }}
                        onClick={findGaps}>
                        <Search size={13} aria-hidden="true" /> Find gaps
                      </button>
                    </div>
                  )}
                </div>
              )}
              <Button variant="secondary" size="sm" icon={Share2} disabled={!effectiveClientId}
                title={effectiveClientId ? 'Share with your customer' : 'Pick a customer first'}
                onClick={() => setShare({ open: true, post: null })}>Share</Button>
            </CalendarToolbar>

            <div className="cal-legend" aria-label="Status legend">
              {STATUS_KEYS.map((s) => (
                <span key={s} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text-secondary)' }}>
                  <StatusPill status={s} />{feed?.counts?.[s] ? feed.counts[s] : ''}
                </span>
              ))}
            </div>

            {error && <Alert variant="danger" onClose={() => setError('')}>{error}</Alert>}
            {feed?.truncated && <Alert variant="warning">Too many posts to show at once. Use the filters or a shorter view.</Alert>}
            {gaps && (
              <Alert variant={gaps.length ? 'warning' : 'success'} onClose={() => setGaps(null)}>
                {gaps.length ? (
                  <span>
                    {gaps.length} day{gaps.length === 1 ? '' : 's'} with nothing planned (outlined).{' '}
                    <Button size="sm" variant="secondary" onClick={() => setPlan({ open: true, dates: gaps })}>Plan these days</Button>
                  </span>
                ) : 'No gaps: every day in this range has something planned.'}
              </Alert>
            )}
            {feedQ.isError && <Alert variant="danger">{apiError(feedQ.error, 'Could not load the calendar.')}</Alert>}

            {noChannels && postCount === 0 && !loading ? (
              <EmptyState icon={Plug} title="Connect a channel"
                description="Connect Facebook, Instagram, LinkedIn or another network to start planning posts."
                action={<Button onClick={() => navigate(isAdminArea ? '/admin/clients' : '/dashboard/settings')}>Connect a channel</Button>} />
            ) : loading ? (
              <div aria-busy="true" aria-label="Loading calendar">
                <Skeleton variant="rect" height={36} style={{ marginBottom: 8 }} />
                <Skeleton variant="rect" height={420} />
              </div>
            ) : (
              <>
                {postCount === 0 && view !== 'list' && view !== 'stats' && (
                  <p style={{ fontSize: 13, color: 'var(--text-tertiary)', margin: 0 }}>
                    Nothing planned here yet. Click an empty slot or press “New post”.
                  </p>
                )}
                {view === 'month' && (
                  <MonthView anchor={anchor} tz={tz} today={today} itemsByDay={itemsByDay} onOpen={(it) => setDetail({ item: it, tab: 'preview' })}
                    onAction={onAction} onCreate={(d) => onCreate(d, null, null)} gapDays={gapSet}
                    onShowDay={(d) => { setAnchor(d); setView('day'); }} maxItems={mobile ? 2 : 3} />
                )}
                {(view === 'week' || view === 'day') && (
                  <div {...(view === 'day' ? swipe : {})}>
                    <TimeGridView days={days} tz={tz} today={today} now={now} itemsByDay={itemsByDay}
                      slots={feed?.slots || []} onOpen={(it) => setDetail({ item: it, tab: 'preview' })} onAction={onAction}
                      onCreate={onCreate} className={view === 'week' ? 'cal-week' : ''} />
                  </div>
                )}
                {view === 'list' && (postCount === 0 && !items.length ? (
                  <EmptyState icon={CalendarDays} title="Create your first post"
                    description={`Nothing planned for ${keyLabel(anchor, { month: 'long', year: 'numeric' })} yet.`}
                    action={<Button icon={Plus} onClick={() => onCreate(anchor < today ? today : anchor, null, null)}>New post</Button>} />
                ) : (
                  <AgendaView itemsByDay={itemsByDay} tz={tz} today={today} onOpen={(it) => setDetail({ item: it, tab: 'preview' })}
                    onAction={onAction} onBulk={onBulk} busy={bulkBusy} />
                ))}
                {view === 'stats' && (effectiveClientId ? (
                  <CalendarStats stats={stats} month={statsM} year={statsY} postsByDate={postsByDate} />
                ) : (
                  <EmptyState icon={CalendarDays} title="Pick a customer" description="Stats are shown for one customer at a time." />
                ))}
              </>
            )}
          </div>
          {!mobile && sidebar}
        </div>
        <DragOverlay dropAnimation={null}>
          {dragItem ? (
            <div className="cal-card--overlay"><PostCard item={dragItem} tz={tz} showActions={false} /></div>
          ) : activeDrag?.idea ? (
            <div className="cal-idea" style={{ width: 220 }}>{activeDrag.idea.title || activeDrag.idea.text_preview}</div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {mobile && (
        <Drawer open={filtersOpen} onClose={() => setFiltersOpen(false)} side="bottom" title="Channels and filters"
          height={Math.round((typeof window !== 'undefined' ? window.innerHeight : 800) * 0.85)}>
          {sidebar}
        </Drawer>
      )}

      {undo && (
        <div className="cal-undo" role="status">
          <span>{undo.message}</span>
          {undo.revert && (
            <Button size="sm" variant="secondary" onClick={() => { const r = undo.revert; setUndo(null); r(); }}>Undo</Button>
          )}
          <button type="button" className="cal-iconbtn cal-iconbtn--ghost" aria-label="Dismiss" onClick={() => setUndo(null)}>×</button>
        </div>
      )}

      <ComposerDrawer open={composer.open} onClose={() => setComposer({ open: false, prefill: {} })}
        clientId={effectiveClientId} workspaces={workspaces} channels={allChannels} tz={tz} prefill={composer.prefill}
        ai={ai} editorBase={`${base}/composer`}
        onSaved={(post, message) => { toast.success(message); refresh(); }} />

      <PostDetailDrawer item={detail.item} tz={tz} open={!!detail.item} initialTab={detail.tab}
        onClose={() => setDetail({ item: null, tab: 'preview' })} onAction={onAction} onChanged={refresh} />

      <PostActionsSheet item={menu} open={!!menu} onClose={() => setMenu(null)} onAction={onAction} />

      <Modal open={!!confirm} onClose={() => setConfirm(null)} size="sm"
        title={confirm?.items?.length > 1 ? `Delete ${new Set(confirm.items.map(sourceKey)).size} posts?` : 'Delete this post?'}
        description="This can't be undone. Posts on several channels are deleted on all of them."
        footer={(
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', width: '100%' }}>
            <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant="danger" onClick={() => deleteItems(confirm.items)}>Delete</Button>
          </div>
        )}>
        <p style={{ margin: 0, fontSize: 13 }}>{confirm?.items?.[0]?.text_preview}</p>
      </Modal>

      <ShareLinkModal open={share.open} onClose={() => setShare({ open: false, post: null })}
        clientId={effectiveClientId} range={range} post={share.post} />

      {aiQ.enabled && (
        <PlanWeekModal open={plan.open} onClose={() => setPlan({ open: false, dates: [] })} clientId={effectiveClientId}
          channels={allChannels} tz={tz} dates={plan.dates}
          onAdded={(ids) => { toast.success(`${ids.length} draft${ids.length === 1 ? '' : 's'} added`); setGaps(null); refresh(); }} />
      )}

      {legacy && <PostFormDrawer date={null} post={legacy} isOpen={!!legacy} clientId={legacy?.client}
        onClose={() => setLegacy(null)}
        onSave={async (data, postId) => {
          try {
            await calendarAPI.updatePost(postId, data);
            setLegacy(null); refresh();
            return { success: true };
          } catch (err) {
            return { success: false, error: apiError(err) };
          }
        }} />}
    </PageContainer>
  );
}
