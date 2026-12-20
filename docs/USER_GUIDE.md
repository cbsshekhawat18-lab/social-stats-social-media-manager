---
title: "User Guide — Using Social Stats Day to Day"
description: "How agencies and teams use Social Stats: composer and scheduler, content calendar, analytics dashboards, unified inbox, AI assistant, WhatsApp campaigns, and client workspaces."
---

# User Guide

How to use Social Stats once it's running. This tour uses the three demo accounts
from `demo_setup` (all password `demo`).

## The three account types

| Account | Demo login | Shell | What they can do |
|---|---|---|---|
| **Superadmin / staff** | `admin@demo.local` | `/admin` | Full admin shell: manage all users, agencies, workspaces, audit logs, trust/approval queues, platform compliance. |
| **Agency member** | `agency@demo.local` | `/dashboard` + `/agency/*` | Shared agency dashboard across all client workspaces, plus agency-only management (clients, approvals, marketplace profile). |
| **End user** | `enduser@demo.local` | `/u` | A single workspace they own; connect their own accounts, view their analytics, approve agency work. |

Sign in via `/login` — one-click buttons pick the account for you.

![The sign-in page with one-click demo accounts for the superadmin, the agency member and the end user](images/login.png)

---

## Modules

### Analytics dashboard
Daily-metric ingestion across the 5 platforms feeds per-client dashboards and a
time-series API. With demo data you'll see 90 days of charts; with real connected
accounts (see [CONNECT_ACCOUNTS.md](CONNECT_ACCOUNTS.md)) it shows live numbers.
AI-narrated monthly reports summarize the trends in plain language.

![The analytics page across all clients: impressions, reach, clicks, video views and followers, then performance by platform](images/analytics.png)

### Composer + scheduling
One editor with per-platform formatting, brand-voice **AI captions**, scheduling,
and a **content calendar**. Agency posts can route through **approval flows**
before they publish. Drafting and scheduling work without connected accounts;
actually publishing needs them.

The [content calendar](CALENDAR.md) shows every post by day, week or month.
Drag posts to move them, filter by channel or tag, and send a customer a
share link so they can approve the plan without logging in.

**Publish → Approvals** shows what waits for approval, what was sent back,
what changed after it was approved, and which platforms failed. Every post has
a **History** with each version, who approved which one, and whether it went
live. See [Approvals and the audit trail](APPROVALS.md).

![The composer: pick the platforms, write once, preview per network, then save, preflight or publish](images/composer.png)

### Unified inbox
One queue across DMs, comments, Google reviews and Telegram chats, with **AI reply suggestions**
in your brand voice. Reply, assign, and resolve from a single screen.


### WhatsApp bot builder
A visual flow editor with conditional branches and **AI chat nodes**. Build
automated WhatsApp conversations, capture leads (pushed to the CRM), and route
click-to-WhatsApp ad traffic into flows. Requires a connected WhatsApp account —
see [CONNECT_WHATSAPP.md](CONNECT_WHATSAPP.md).

The same flows can run on a **Telegram bot**
([CONNECT_TELEGRAM.md](CONNECT_TELEGRAM.md)). When you publish, **Runs on**
chooses WhatsApp, Telegram or both.

The **AI agent** (**Messaging → AI Agent**) answers WhatsApp and Telegram
messages that no flow handles: it uses your knowledge base, saves leads and
hands the chat to a person when needed. Flows always run first. See
[AI_AGENT.md](AI_AGENT.md).

Bot pages work across both channels: **Conversations**, **Leads**, the
**Hand-off queue** and **Analytics** have a channel filter, each flow card shows
where it **Runs on**, and **Test mode** can simulate a WhatsApp or a Telegram
customer. **Contacts** has a WhatsApp and a Telegram tab.


### Agency marketplace
A two-sided directory: end users can browse and invite an agency to manage their
workspace, and agencies can publish a marketplace profile. Invitations and
client/agency relationships are managed here.

### AI assistant
A **Cmd/Ctrl+J** assistant with tool use, available throughout the app. It draws
on brand-voice training, your analytics, and insights/forecasts. Powered by
Anthropic Claude — set `ANTHROPIC_API_KEY` to enable it (see
[CONFIGURATION.md](CONFIGURATION.md)).

![AI Studio: Smart Composer, Caption Writer, Post Ideas, Hashtag Research, AI Reply Suggestions, AI Insights and Brand Voice](images/ai-studio.png)

### Automations
IF-this-THEN-that rules across every connected platform, such as a keyword in a
comment triggering a template reply. Start from a blank rule or one of the
templates: auto-thanks for 5-star reviews, alerts on negative sentiment, AI
smart replies to comments, tagging urgent keywords, a webhook on every new DM.

![Automations: build a rule, or start from a template](images/automations.png)

---

## A suggested first walkthrough (demo data)

1. Sign in as **agency** (`agency@demo.local`) → land on `/dashboard`; explore the
   cross-client analytics.
2. Open the **composer**, draft a post, try an AI caption, and schedule it on the
   calendar.
3. Open the **inbox** and try an AI reply suggestion.
4. Sign in as **end user** (`enduser@demo.local`) → see the single-workspace view
   and the agency relationship.
5. Sign in as **superadmin** (`admin@demo.local`) → browse the admin shell, audit
   log, and approval queues.

When you're ready for real data, connect accounts
([social](CONNECT_ACCOUNTS.md) / [WhatsApp](CONNECT_WHATSAPP.md)) and turn off the
demo seed.
