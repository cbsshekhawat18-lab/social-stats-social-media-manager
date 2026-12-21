# Changelog

## [Unreleased]

A new **content calendar** with optional AI, an **approval audit trail**, an
**AI agent** for WhatsApp and Telegram, **Telegram everywhere** in the bot pages, **Telegram bots**, **bring
your own WhatsApp provider**, and the WhatsApp bot builder: engine fixes, flow
versions, validation, AI nodes and analytics. See `docs/CALENDAR.md`,
`docs/APPROVALS.md`,
`docs/AI_AGENT.md`, `docs/CONNECT_TELEGRAM.md` and `docs/CONNECT_WHATSAPP.md`.

### Content calendar

- The calendar page is rebuilt: **Day, Week, Month and List** views plus
  Stats, today / previous / next, a date picker, the workspace time zone, and
  shortcuts (`t`, `d` `w` `m` `l`, `←` `→`). It remembers your last view.
- One feed for everything: composer posts (one card per platform), legacy
  calendar posts, recurring posts and notes, with six statuses (draft, needs
  approval, scheduled, publishing, published, failed). **Retry** on failed
  posts.
- **Drag and drop** with the mouse, touch or keyboard: 15-minute snapping in
  Day and Week, Month keeps the time, **Undo**, and an alert with rollback if
  the server refuses. Published posts and past times can't be dropped on.
- Click an empty slot to open the composer with that time. **Add to next free
  slot** and best-time suggestions use the workspace's posting schedule and
  analytics.
- A collapsible **sidebar** (a drawer on phones): customer picker for agencies
  and admins, channels with avatars and show/hide, filters for status,
  platform, tag and creator, and an **Ideas** list of undated drafts you can
  drag onto a day.
- Card actions: preview (Instagram, Facebook, LinkedIn, X), duplicate,
  statistics, delete and open in editor. List view has bulk move, duplicate,
  delete and tag.
- **Client share links**: signed, expiring, revocable, read-only links where a
  customer can **Approve** or **Request changes** without logging in.
  Approving never publishes. Rate-limited.
- **Team comments** on posts, with a count on the card.
- **Optional AI**, off unless the server has `ANTHROPIC_API_KEY` and it is on
  for the workspace and the user: write, rewrite, adapt per platform,
  hashtags, alt text, translate, opt-in autocomplete, **Plan my week**
  (adds ticked ideas as drafts only) and **Find gaps**. AI never publishes,
  schedules or changes a post by itself.
- Posts and calendar posts have **tags**. New endpoints under
  `/api/calendar/` (feed, channels, backlog, share-links, comments,
  best-times, next-slot, find-gaps, ai/*), `POST
  /api/composer/posts/<id>/reschedule/`, and the public
  `/api/public/calendar-share/<token>/`. All additive.
- The global ✨ assistant button now hides while a drawer or modal is open, so
  it no longer covers their buttons.
- **Upgrading:** run `migrate` (0073). No new settings.

### Approvals and audit trail

- **Every post is versioned.** Each change to the text, media, platforms or
  per-platform text creates a numbered version with who made it and from
  where (composer, calendar, AI, approval).
- **Approvals are tied to a version.** Each approval records the version, who
  approved, when, through which channel (in the app, a customer share link,
  or an agency approval request) and an optional note. Self-approvals are
  flagged.
- **Editing after approval needs approval again.** The approval no longer
  counts, the post goes back to waiting, and the edit is logged as an
  "approval reset". Publishing checks the approved version and its content
  hash when the scheduler picks a post up and again before each platform.
- **Approve, Request changes and Reject** (with a note) for a specific
  version; approving a stale version returns `409 stale_revision` instead of
  approving text the reviewer didn't see. Approving a post scheduled for later
  keeps it scheduled instead of publishing at once.
- A new **Approvals** page: Waiting, Changes requested, Edited after approval,
  Needs attention (failed platforms, late or stuck posts), Live this week, and
  the **audit log as CSV** (up to 92 days, formula-safe).
- A **History** tab on every post: approval state, "did it go live?" per
  platform with the version that went out, a word-level diff between any two
  versions, and the full timeline. Calendar cards show "Edited after approval"
  and "Changes requested" badges.
- **Share links** show the version and record the customer's decision against
  it; a decision on an outdated version is refused with a reload prompt.
- A **"Posts need approval before they publish"** switch per workspace. The
  owner, admins and assigned staff can change it; agencies can't switch off
  their customer's approval. Turning it on moves scheduled, unapproved posts to
  waiting. Changes go to the activity log.
- New endpoints: `…/composer/posts/<id>/request_changes/`, `…/reject/`,
  `…/history/`, `/api/approvals/tracker/`, `/api/approvals/settings/`,
  `/api/approvals/audit-export/`. Calendar feed items gain `revision` and
  `approval_state`. All additive.

### AI agent

- New **Messaging → AI Agent** page (Setup, Knowledge, Test chat,
  Performance). When turned on, Claude answers WhatsApp and Telegram messages
  that **no flow handles**; flows always run first, and anything the agent
  can't take goes to the Inbox as before. Off by default.
- Tools, each switchable: save a lead (tagged `ai_agent`, one per
  conversation), update the contact (name, email, add tags), hand off to a
  person, search the knowledge base, and read-only **https** lookups you
  configure (SSRF-checked, 5 s timeout, 2 KB, no credentials sent).
- Safety: the agent acts only on the customer it is talking to; customer text,
  knowledge and lookup results are treated as data, not instructions;
  hand-off words (`human`, `agent`, …) pass the chat to a person at once.
- Limits: per-channel switch, working hours, replies per conversation
  (default 40), tool calls per reply (default 3), an optional monthly message
  budget, and the existing `AI_PER_CLIENT_DAILY_LIMIT`. On a limit or an AI
  error the customer is told a teammate will reply and the chat is handed off.
- Memory: long conversations keep a running summary refreshed every 8 turns.
  **AI chat** nodes in flows use it too, and their default turn limit is now
  **40** (was 12).
- The system prompt knows the channel and formats replies for it (no markdown
  on Telegram).
- Test chat runs tools in dry-run mode: nothing is saved or sent.
- Optional **semantic knowledge search** with Voyage AI (`VOYAGE_API_KEY`).
  Vectors are stored as JSON (no `pgvector` needed); search falls back to
  keywords if Voyage is unreachable. New command `reindex_knowledge`.
- New endpoints: `GET/PUT /api/ai-agent/config/`, `POST /api/ai-agent/test/`,
  `GET /api/ai-agent/stats/`. Agent conversations have
  `triggered_via = ai_agent`.
- **Upgrading:** run `migrate` (0072). New optional settings `VOYAGE_API_KEY`,
  `VOYAGE_API_BASE_URL`, `KNOWLEDGE_EMBEDDINGS_PROVIDER`,
  `KNOWLEDGE_EMBEDDINGS_MODEL`. Restart Celery (new task
  `index_knowledge_doc`). Turning the agent on sends customer messages to
  Anthropic; review your privacy notice.

### Telegram everywhere

- **Conversations**, **Leads**, the **Hand-off queue** and **Analytics** have a
  channel filter and show a WhatsApp or Telegram badge with the contact's
  name (never the internal `tg:` id). Analytics has a per-channel breakdown.
- **Contacts** has WhatsApp and Telegram tabs (`?channel=telegram`).
- **Messaging overview** (new sidebar item) and the client dashboard show
  today's conversations, leads and waiting hand-offs per channel, with a
  connect button for a channel that isn't set up. **Settings → Accounts** and
  onboarding show both channels' connection status.
- Flow cards show **Runs on**. **Test mode** can simulate a Telegram customer
  (pick one of your Telegram contacts). The node inspector notes how a node
  behaves on Telegram.
- Campaigns, templates, lists and click-to-WhatsApp ads are marked
  **WhatsApp only**. The Inbox pill now reads **Telegram**.
- API, all additive: `channel` filter on `/api/bot-conversations/` and
  `/api/leads/`; `contact_display`, `contact_channel` and `contact_username` on
  conversations and leads, `contact_display` on inbox threads; `channels` on the flow list;
  `messaging.by_channel` on `/api/dashboard/today/`; `channel` in bot
  analytics; `{"channel": "telegram", "contact_id"}` on
  `POST /api/bot-flows/<id>/test/`.
- Admin client switcher: picking a client now sticks (it only opened the
  client's page before), and the messaging and AI agent pages use it. The
  admin bot pages keep the Messaging sidebar open, the breadcrumb writes
  "AI Agent", and sidebar headings with nothing you can open are hidden.
- Phones: wide tables scroll inside their card instead of widening the whole
  page (contacts, leads, flow analytics), the GDPR request form fits, and the
  onboarding stepper shows icons only so its labels don't overlap.
- Marketing pages, the changelog page and the Privacy Policy, Terms and GDPR
  pages mention the AI agent, Telegram and Voyage AI. **Have the legal pages
  reviewed before you rely on them.**

### Telegram

- Each workspace can connect one Telegram bot in **Messaging → Telegram bot**
  (token from @BotFather). Published bot flows run on it unchanged: buttons
  and lists become inline buttons, location requests a share-location button,
  templates are sent as text. There is no 24-hour window on Telegram.
- **Runs on** (WhatsApp / Telegram) when publishing limits a flow to a channel
  (`trigger_config.channels`; no list = every channel).
- `t.me/<bot>?start=CODE` deep links start link-referral flows. `/stop` opts a
  user out, `/start` opts them back in. Group chats are ignored.
- Every message and bot reply is copied to the unified Inbox (platform
  `telegram`, pill **Telegram**); a thread is unread only when no flow handled the
  message, and Inbox replies go out through the bot.
- Leads from Telegram have `source_channel = telegram` and no phone number.
- The token is stored encrypted and never returned, logged or put in error
  messages. Each bot has its own webhook URL and secret
  (`X-Telegram-Bot-Api-Secret-Token`); a bot can belong to one workspace only.
- Telegram contacts are kept out of WhatsApp contacts, lists, campaigns, the
  WhatsApp inbox and direct sends. `GET /api/whatsapp/contacts/` takes
  `?channel=telegram` or `?channel=all` (default `whatsapp`).
- New endpoints: `/api/telegram/bot/` (GET/POST/DELETE),
  `/api/telegram/bot/test/`, `/api/telegram/bot/refresh_webhook/`,
  `/api/telegram/webhook/<key>/`. New setting `TELEGRAM_API_BASE_URL`.
- **Upgrading:** run `migrate` (0071). Existing contacts become channel
  `whatsapp`. To use Telegram, set `BACKEND_PUBLIC_URL` to an **https**
  address (Telegram refuses http webhooks) and keep the Celery worker
  running; tokens are encrypted with the key that protects WhatsApp keys.
- **Known limitations:** users must message the bot first (no Telegram
  campaigns); Telegram doesn't share phone numbers; incoming photos and files
  aren't downloaded; outgoing media must be public URLs; private chats only.
  The WhatsApp and Telegram pages act on the signed-in user's own workspace,
  so admins, staff and agency users can't pick a client workspace there yet.
  See `docs/CONNECT_TELEGRAM.md#known-limitations`.

### Fixes

- **Retry no longer creates duplicate posts.** Retrying a partly published post
  now sends it only to the platforms that failed; the ones that succeeded keep
  their original post and link. A post is no longer shown as partly published
  while a platform is still waiting (for example on a rate limit), and a
  publish task that is delivered twice doesn't post twice. To post again on
  purpose, use **Duplicate**.
- When a post fails on every platform, the failure notification and activity
  entry are now created, with the reason.
- Preflight checks the media attached to each platform: missing or foreign
  uploads, non-URL media, carousels with fewer than 2 items, and image/video
  posts with nothing attached are reported.
- Tenant guards: creating an alert for another workspace is refused, and
  workspace-scoped create/update calls reject related objects from another
  workspace; the workspace of a saved object can't be changed.
- AI and WhatsApp provider errors no longer show internal exception text.
- WhatsApp: "add to list" and list add/remove counts report only real changes
  and only use contacts of the list's workspace; cancelled campaigns can't be
  retried; opening an inbox thread marks its messages read.

### WhatsApp providers

- Each workspace now picks its provider in **WhatsApp → Settings** and enters
  its own credentials: **Meta WhatsApp Cloud API** (direct), **Pinbot**, or
  **any Cloud API compatible provider** (base URL + auth header). Pinbot is no
  longer the only option. `GET /api/whatsapp/providers/` lists them.
- Each account has its own webhook URL (`/api/whatsapp/webhook/<key>/`) and
  verify token. Meta deliveries are verified with the App Secret
  (`X-Hub-Signature-256`); other providers send `X-Webhook-Secret`. Events on
  an account's webhook are processed for that workspace only.
- Stored keys are never returned by the API and are never sent to an endpoint
  they weren't entered for: switching provider or changing a custom base URL
  needs the key again. Custom base URLs must be public https; API calls no
  longer follow redirects; media URLs returned by a provider are checked
  before download.
- Fixed: connecting an account from the Settings page failed because the form
  doesn't send `client` — the workspace is now taken from the signed-in user.
- **Upgrading:** run `migrate` (0070). Existing accounts become provider
  *Pinbot* with the same key and need no changes; the shared
  `/api/whatsapp/webhook/` URL and `WHATSAPP_WEBHOOK_SECRET` keep working. Set
  `BACKEND_PUBLIC_URL` so the Settings page shows the right webhook address.
  The status-page service id `pinbot` is now `whatsapp`
  (`health:incident:whatsapp`).

### Upgrading

- Run `migrate` (0074): post versions and the approval event log. Existing
  posts get "version 1" the first time they're saved after the upgrade, and an
  earlier approval is attached to it.
- **A post edited after approval now waits for approval again** in workspaces
  that require approval. Before, an approval stayed valid after edits.
- Run `migrate` (0067–0069): flow versions, `Client.bot_abandon_after_minutes`,
  the knowledge base, a unique constraint on WhatsApp message ids (later
  duplicates get their id blanked, rows are kept), and a recount of each
  flow's completed conversations. Published flows are snapshotted as version 1.
- **Edits to a live flow now reach customers only after you publish again.**
  Conversations run on the version that was live when they started.
- **Free-form messages are no longer attempted outside WhatsApp's 24-hour
  window.** Give nodes that run after a long wait a fallback template, or use a
  Send Template node; otherwise the conversation ends as failed.
- Publishing is blocked by validation errors that were previously allowed
  (e.g. more than 3 buttons, an unreachable node, a condition with one output).
  Flows that are already live keep running.
- Restart Celery workers and beat: new tasks, and the bot engine's tasks are
  now registered at worker start (`CELERY_IMPORTS`).

### Added

- Flow versions: snapshot on publish, version history and restore in the
  editor; `GET /api/bot-flows/{id}/versions/`, `POST …/rollback/`.
- Flow validator with node-level errors and warnings, shown in an editor
  panel with the affected nodes outlined.
- AI: knowledge base (documents, API, page) for AI Chat; **AI Extract** and
  **AI Intent** nodes; replies in the customer's language (English / Hindi /
  Hinglish); AI chat sends real conversation turns.
- **Add to List** and **Push to CRM** nodes.
- `no match`, `invalid` and `timeout` outputs; AI fallback for unexpected
  answers; retry limits; answer timeouts with a one-time reminder; fallback
  templates.
- Business hours are enforced; idle conversations are marked abandoned
  (`bot_abandon_after_minutes`, beat task every 15 minutes).
- Analytics: per-node funnel and ad → conversation → lead → converted with
  cost per lead.
- `pytest` + `pytest-django` (dev) — `cd backend && pytest`.

### Fixed

- A flow's completed count was stuck at 1.
- Duplicate webhook deliveries ran the bot twice; two messages arriving
  together could walk the same conversation concurrently.
- A reply during a Wait made the next node run twice.
- Random Split with unlabelled connections always took the first one.
- Handoff picked an agent at random and accepted users from other workspaces.
- Wait / webhook tasks were not registered in a freshly started worker.
- CTWA leads carried the ad's URL instead of the campaign id, so campaign
  lead and conversation counters never moved.

### Removed

- The `rate_limit` node type (it never had a handler; per-contact rate limits
  are in Bot Safety).

## [2.0.0] - 2026-11-13

A security-hardening and platform-upgrade release. **It changes how the app is
configured and started** — read *Upgrading from 1.0.0* before deploying.

### Upgrading from 1.0.0

- **Docker:** copy `.env.docker.example` → `.env.docker` and set `SECRET_KEY`
  (50+ chars), `FIELD_ENCRYPTION_KEYS`, and the webhook secrets (or
  `ALLOW_UNSIGNED_WEBHOOKS=True`). Pass `--env-file .env.docker` to every
  `docker compose` command.
- **`DEBUG` now defaults to `False`**, and with it off the app refuses to start
  on a weak/placeholder `SECRET_KEY`, empty `FIELD_ENCRYPTION_KEYS`, `*` in
  `ALLOWED_HOSTS`, or missing webhook secrets. Set `DEBUG=True` for local dev.
- **Existing data:** if `FIELD_ENCRYPTION_KEYS` was never set, stored tokens are
  encrypted with a key derived from `SECRET_KEY`. Set
  `FIELD_ENCRYPTION_KEYS=<new key>,<old SECRET_KEY>` and run
  `rotate_encryption_keys` *before* changing `SECRET_KEY` — see
  `docs/GOING_LIVE.md`.
- **Run `migrate`** (Docker does this on start): image-field validators, a
  state-only migration for Django 5, and django-axes' own new migrations.
- **Python 3.11+** is required (Django 5.2, Pillow 13).
- **WhatsApp/Pinbot:** the webhook secret is accepted only in the
  `X-Webhook-Secret` header, no longer as `?secret=`.
- **Meta:** set the app's Webhooks subscriptions to v24.0;
  `META_WEBHOOK_SECRET` is your App Secret.
- **Demo accounts:** `demo_setup` needs `--i-know-this-is-not-production` when
  `DEBUG=False`; the one-click demo buttons only appear in a frontend built
  with `REACT_APP_SHOW_DEMO=true` (prebuilt images don't have them).
- Upgrade the backend and frontend together: social login now hands the SPA a
  one-time code that the new frontend exchanges.

### Security

- Uploads are typed from their content (Pillow / container magic bytes), not
  the client's Content-Type or extension; allow-list of JPEG/PNG/GIF/WebP,
  MP4/MOV/WebM and PDF; SVG, HTML and polyglots rejected; size cap
  `MEDIA_MAX_UPLOAD_MB`. nginx serves `/media/` with a sandbox CSP, `nosniff`
  and forced download for non-image/video files.
- Client IP comes from `REMOTE_ADDR`, or the N-th `X-Forwarded-For` entry from
  the right with `TRUSTED_PROXY_COUNT=N` — rotating the header no longer
  escapes login/signup/MFA throttles or API-key IP allow-lists. django-axes
  uses the same logic.
- Social login no longer puts JWTs in the redirect URL (one-time 60 s code,
  `POST /api/auth/social/exchange/`).
- Social login validates OAuth `state` and goes through MFA; password reset
  revokes existing sessions and refresh tokens (coordinated disclosure —
  thanks to Dicky Mulia Fiqri, see `SECURITY.md`).
- Webhooks fail closed: Meta events are rejected without `META_WEBHOOK_SECRET`
  (except in `DEBUG`).
- The SPA is served with a Content-Security-Policy (`script-src 'self'`,
  `frame-ancestors 'none'`), X-Frame-Options, Referrer-Policy and
  Permissions-Policy.
- Demo accounts can no longer be created on, or advertised by, a production
  build.

### Added

- Shared Redis cache (`REDIS_CACHE_URL`) for throttles and one-time codes.
- `.env.docker.example`; settings `TRUSTED_PROXY_COUNT`, `MEDIA_MAX_UPLOAD_MB`,
  `ALLOW_UNSIGNED_WEBHOOKS`, `REDIS_CACHE_URL`, `META_API_VERSION`; frontend
  build argument `REACT_APP_SHOW_DEMO`. All documented in
  `docs/CONFIGURATION.md`.

### Changed

- Meta Graph API v24.0 everywhere (`META_API_VERSION`). Insights metrics Meta
  removed on all versions were replaced (`page_impressions_unique` →
  `page_total_media_view_unique`, `post_impressions_unique` →
  `post_total_media_view_unique`, `page_daily_unfollows` →
  `page_daily_unfollows_unique`, Instagram `video_views` / `plays` → `views`).
  Facebook "reach" now uses the views metric, which Meta says is not 1:1 with
  the old one.
- Django 5.2 LTS, Django REST Framework 3.18, anthropic Python SDK 1.x,
  django-axes 8, Celery 5.7; React Router 7, Recharts 3, lucide-react 1,
  framer-motion 13, jsPDF 4. `pip-audit` and `npm audit --omit=dev` are clean.
- README and docs refreshed for first-time visitors and the new Docker setup;
  demo GIF and screenshot re-recorded.

### Fixed

- Facebook and Instagram metric syncs that failed because of removed metrics;
  a rejected metric no longer blanks the whole insights call.
- AI calls on Opus 4.7+ (`AI_DEEP_MODEL`) that failed because a `temperature`
  was sent.
- Social sign-in now loads the user before redirecting, instead of bouncing to
  `/login`.
- The test suite no longer writes files into `backend/media/`.

## [1.0.0] - 2026-08-20

First tagged release.

### Changed — Social Stats is now free & open source (MIT)

Payments and paid plans were removed; the product is free and self-hostable
under the MIT License (Copyright © 2026 Chandrabhan Shekhawat — Gigai Kripa
Services).

**Removed**
- Razorpay billing integration: checkout/confirm/cancel/invoice/webhook
  endpoints (`billing_views.py`) and their routes; the Razorpay healthcheck.
- Frontend Pricing page, Agency/End-user billing pages, Refund Policy page, the
  billing API client, pricing teasers, and the Razorpay integration card.
- "Billing"/"Agency billing" navigation entries and the billing notification
  event.

**Changed**
- All plan quotas are now unlimited for both account types (`end_user` and
  `agency_member`); `usage_limits` checks always allow. Role separation
  (end-user vs agency vs superadmin) is unchanged.
- Legal pages drop the payment processor (Razorpay) from sub-processor/cookie
  lists; the operator is now "Gigai Kripa Services".

**Database (legacy / unused)**
- The billing models (`Subscription`, `Invoice`) and **all historical
  migrations are kept as-is** — no tables were dropped. These tables are now
  **unused/legacy** inert storage; the app still `migrate`s cleanly from an
  empty database. Migration `0064_rename_gateway_fields` renames the former
  `razorpay_*` columns to neutral `gateway_*` names (a pure column rename — no
  data loss). They may be removed in a future migration if desired.
