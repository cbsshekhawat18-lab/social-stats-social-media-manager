---
title: "Content Calendar — Plan, Drag and Approve Posts (with Optional AI)"
description: "The Social Stats content calendar: Day, Week, Month and List views, drag-and-drop rescheduling with undo, a channel sidebar, client share links for approval, team comments, and optional AI helpers that only ever create drafts."
---

# Content calendar

The calendar shows every post for a workspace in one place: composer posts
(one card per platform), legacy calendar posts, recurring posts and notes.
You can plan, move, preview and get approval for posts without leaving it.

Open **Publish → Calendar** (`/dashboard/analytics/calendar`, or
`/admin/analytics/calendar` for admins and staff).

![Month view with the channel sidebar, status counts and posts for a café](images/calendar-month.png)

## Views

| View | What you see |
|---|---|
| **Day** | One day in 15-minute slots. On a phone, swipe left or right to change the day. |
| **Week** | Seven days in 15-minute slots. Posts at the same time sit side by side. |
| **Month** | Six weeks. Each day shows its first posts and "+N more". |
| **List** | Every post in the range, grouped by day, with bulk actions. Phones open in this view by default. |
| **Stats** | The publishing stats for the month (one customer at a time). |

The calendar remembers the last view you used on that browser. The toolbar has
**Today**, previous / next, a date picker and the time zone in use. Times are
shown in the **workspace's time zone** (Settings → workspace), not the
browser's.

Keyboard shortcuts (when you're not typing in a field):

| Key | Action |
|---|---|
| `t` | Today |
| `d` `w` `m` `l` | Day, Week, Month, List |
| `←` `→` | Previous / next period |

![Week view in dark mode](images/calendar-week-dark.png)

### Post cards

The coloured left border and the icon show the status: **Draft**, **Needs
approval**, **Scheduled**, **Publishing**, **Published** or **Failed**. Dashed
cards are repeats of a recurring post (open the original to change them).
Cards also show a 💬 count when the team has left comments, and ✨ when AI
helped write the post.

Hover a card (or long-press it on a phone) for quick actions: **Preview**,
**Duplicate**, **Statistics**, **Delete** and **Open in editor**. A failed post
also has **Retry**. Click a card to open its details: a preview of how it
looks on Instagram, Facebook, LinkedIn or X, its statistics, and comments.

## Drag and drop

Drag a card to a new time. In Day and Week the time snaps to 15 minutes; in
Month the post keeps its time and only the day changes.

- The move is shown at once and saved in the background. **Undo** puts it
  back. If the server refuses the move, the card returns and an alert says
  why.
- Published posts, posts that are publishing, and recurring repeats can't be
  moved.
- You can't drop a post on a time that has already passed.
- A **failed** post moved to a new time becomes **scheduled** again. A draft
  stays a draft.

**With the keyboard:** focus a card with `Tab`, press `Space` to pick it up,
move with the arrow keys, `Space` to drop or `Esc` to cancel. `Enter` opens
the card.

## Creating posts

Click an empty slot, or the **+** on a day, to open the composer with that
date and time filled in. If you filtered the calendar to one platform, that
channel is ticked too.

The composer has the customer, channels, text with a character counter per
platform, an image URL, the date and time, tags, and a live preview. Under the
date it suggests **good times** for this workspace (from its own analytics,
then its posting schedule, then industry defaults). Buttons:

- **Save draft**
- **Add to next free slot**: schedules the post in the next free time from
  the workspace's posting schedule
- **Schedule**
- **Full editor** opens the full composer page.

## Sidebar: customers, channels and filters

On wide screens the sidebar sits on the right and can be collapsed; on phones
it opens from **Filters**.

- **Customer**: agencies and admins pick one customer or **All customers**.
  The choice is kept in the page address (`?client=`), so you can bookmark
  it.
- **Channels**: every connected account with its avatar, grouped by customer.
  The eye button hides or shows that channel's posts.
- **Status**, **Platform**, **Tag or campaign** and **Created by** filters.
- **Ideas**: drafts without a date. Drag one onto a day to plan it.
- **AI assistance** switches (see below).

## Planning

- **Posting schedule slots.** Free times from the workspace's posting
  schedule show as dashed boxes in Day and Week. Click one to create a post
  there. There is no screen to edit the schedule yet: set it with
  `GET/POST /api/calendar/schedule/` (weekday, hour, minute, platform).
- **Tags.** Give posts a tag or campaign name (`launch`, `summer`) and filter
  the calendar by it.
- **Bulk actions in List view.** Tick posts to move them by N days, duplicate,
  delete or change their tag.

## Share with a customer for approval

**Share** creates a read-only link to the plan that a customer can open
without logging in.

1. Pick the range (or share one post from its menu), a label, and how long
   the link works (1 to 90 days, default 14).
2. Copy the link and send it.
3. The customer sees each post as it will look on its platform, can enter
   their name, and can **Approve** or **Request changes** (with a message).

![The public share page with platform previews and Approve / Request changes](images/calendar-share.png)

What happens:

- Each post shows its **version**. The customer's decision is recorded
  against that exact version, with their name and the link they used. If the
  team edits the post while the page is open, the customer is asked to
  reload before deciding.
- **Approve** on a post that needs approval marks that version approved and
  schedules it, if its time is still in the future. It never publishes
  anything.
- **Request changes** clears any approval, adds the message to the post's
  comments, and (in a workspace that requires approval) moves a scheduled
  post back to waiting.
- Who approved which version, and what changed since, is on the post's
  **History** tab and the **Approvals** page. See
  [Approvals and the audit trail](APPROVALS.md).
- The link only shows the shared posts, without internal notes, team comments
  or anything from other customers.
- Links are signed, expire, and can be revoked at any time from **Share**.
  The public pages are rate-limited (60 views and 10 replies a minute per
  address).

## Team comments

Every post has a **Comments** tab in its details. Comments from the team and
replies from share links appear there, and the count shows on the card. You
can delete your own comments.

## AI assistance (optional)

The calendar works fully without AI. AI helpers appear only when **all** of
these are true:

- the server has an `ANTHROPIC_API_KEY` (see [Configuration](CONFIGURATION.md))
- AI is on for the workspace (sidebar → **On for this workspace**; owners,
  staff and admins can change it)
- **Show AI suggestions** is on for you

**AI never publishes, schedules or changes a post by itself.** Everything it
writes appears as a suggestion marked "AI suggestion · draft" until you click
**Replace**, **Insert below** or **Add as drafts**.

![The composer with the AI assistant panel open](images/calendar-composer-ai.png)

In the composer, **✨ AI** opens one side panel with:

| Tool | What it does |
|---|---|
| **Write from idea** | A few post options in your brand voice. |
| **Rewrite** | Shorter, longer, friendlier, more professional and more. |
| **Adapt per platform** | One version per selected platform, flagged if it's over that platform's limit. |
| **Hashtags** | Hashtags for the text and platform. |
| **Alt text** | A description of the image for screen readers. |
| **Translate** | The text in another language. |

**Autocomplete while typing** is a separate, off-by-default switch for you: it
shows grey ghost text after a pause, and `Tab` accepts it.

On the calendar, the **AI** menu has:

- **Plan my week**: proposes posts for the week. Tick the ones you want; they
  are added as **drafts** in free slots, nothing is scheduled.
- **Find gaps**: outlines the days from today where a connected channel has
  nothing planned. This doesn't call the AI.

Each AI call shows a spinner and can be cancelled. Errors show as an alert
without technical details. Requests count toward the workspace's daily AI
limit (`AI_PER_CLIENT_DAILY_LIMIT`), and the sidebar shows what's left today.
Posts written with AI are marked AI-assisted.

## On a phone

![The calendar on a phone: month view, list view in dark mode, and the composer as a bottom sheet](images/calendar-mobile.png)

The List view opens by default. Tap a card to open it, long-press for its
actions, and swipe in Day view to change the day. The composer, post details
and filters open as bottom sheets.

## API

All endpoints need a logged-in user and only return workspaces that user may
see. The two `public/` endpoints need a share token instead.

| Endpoint | Purpose |
|---|---|
| `GET /api/calendar/feed/?start=&end=&client_id=` | All calendar items in a range (dates, end inclusive, at most 62 days). Optional filters `statuses`, `platforms`, `tags`, `created_by`. |
| `GET /api/calendar/channels/` | Workspaces and connected channels for the sidebar. |
| `GET /api/calendar/backlog/` | Undated drafts (Ideas). |
| `POST /api/composer/posts/<id>/reschedule/` | Move a post: `{"scheduled_at": "..."}`. |
| `GET/POST /api/calendar/share-links/`, `POST …/<id>/revoke/` | Create, list and revoke share links. |
| `GET /api/public/calendar-share/<token>/`, `POST …/feedback/` | The public share page and Approve / Request changes. |
| `GET/POST /api/calendar/comments/`, `DELETE …/<id>/` | Team comments on a post. |
| `GET /api/calendar/best-times/`, `/next-slot/`, `/find-gaps/` | Planning helpers (no AI). |
| `GET/PUT /api/calendar/ai/settings/`, `POST …/ai/assist/`, `…/ai/autocomplete/`, `…/ai/plan-week/`, `…/ai/add-drafts/` | AI helpers. They return `403` with `code: "ai_disabled"` when AI is off. |

Each feed item has `kind`, `id`, `source`, `client`, `platform`, `account`,
`status`, `scheduled_at`, `published_at`, `text_preview`, `thumbnail`, `tags`,
`can_edit`, `can_drag` and `metrics`.
