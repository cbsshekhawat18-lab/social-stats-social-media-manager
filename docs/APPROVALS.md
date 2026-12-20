---
title: "Approval Audit Trail — Who Approved Which Version of Every Social Post"
description: "Track social media post approvals in Social Stats: every version is saved, every approval is tied to the exact version it covered, edits after approval need approval again, and you can see who approved, through which channel, when, and whether it went live on each platform. Export the audit log as CSV."
---

# Approvals and the audit trail

When a post goes out in the wrong form, the first question is "who approved
this, and was it this version?". Social Stats answers that for every post
written in the composer or the content calendar:

- **Every version is kept.** Each edit to the text, media, platforms or
  per-platform text creates a new numbered version (v1, v2, …).
- **An approval belongs to one version.** It records who approved it, when,
  how (in the app, through a customer share link, or through an agency
  approval request), and an optional note.
- **Editing after approval needs approval again.** If someone changes an
  approved post, the approval no longer counts: the post goes back to
  *waiting for approval* and can't publish until someone approves the new
  version.
- **You can see whether it went live.** For each platform: live (with a link),
  failed (with the reason), publishing, waiting or not sent yet, and which
  version went out.
- **Everything is in one log** that you can filter, read per post, or
  download as CSV for a client or an auditor.

![The Approvals page with posts waiting for approval, their platforms and actions](images/approvals-tracker.png)

## Turn approval on

Approval is a setting on each workspace. Open **Publish → Approvals**, pick
the customer if you manage several, and switch on **Posts need approval
before they publish**.

- When it's on, a new or edited post waits for approval before it can be
  scheduled or published. Posts that were already scheduled and aren't
  approved move to **Waiting** straight away, so you can review them before
  their time.
- When it's off, posts still get versions and a history, so you can always
  see who changed what; they just don't wait for anyone. Posts already
  waiting stay in **Waiting** until someone approves them.
- The workspace's owner, admins and assigned staff can change it. An agency
  sees the setting for its customers but can't switch it off: the customer
  decides. Each change is written to the activity log with who made it.

Separately, a customer can make its agency ask before publishing (the
agency's permissions, "needs approval" for publishing posts). When the
customer approves such a request, it shows up in the same history, marked
"via agency request".

## The Approvals page

Open **Publish → Approvals** (`/dashboard/analytics/approvals`, or
`/admin/analytics/approvals` for admins and staff). Agencies and admins can
pick one customer or see all of them. The page has six lists:

| List | What's in it |
|---|---|
| **Waiting** | Posts waiting for approval, oldest request first, with who sent them and how long they have waited. |
| **Changes requested** | Posts someone sent back, with their note. |
| **Edited after approval** | Posts that were approved and then changed. They need approval again. |
| **Needs attention** | Approved posts with a problem: a platform failed, a post is more than 15 minutes late, or it has been "publishing" for more than 30 minutes. |
| **Live this week** | What went live in the last 7 days, with a link per platform. |
| **Audit log** | Download the full event log as CSV. |

Each post shows its version (`v2`), its approval state, a chip per platform,
and these actions:

- **Approve vN** approves exactly the version shown. If someone edited the
  post after the list loaded, you get "This post changed" instead of
  approving something you haven't seen.
- **Request changes** asks for a note, clears any approval and sends the
  post back. The note also appears in the post's comments.
- **Reject** asks for a reason and cancels the post. It won't publish.
- **History** opens the post's full history (below).
- **Edit** opens it in the composer.

A post approved for a future time stays scheduled for that time. A post
whose time has passed (or has none) publishes straight away.

![Posts edited after approval, in dark mode](images/approvals-outdated-dark.png)

![Needs attention: an approved post where LinkedIn failed with an expired token](images/approvals-needs-attention.png)

## A post's history

Open **History** on the Approvals page, or click a post in the calendar and
choose the **History** tab. It shows:

1. **Approval state**: for example "Version 1 was approved by Riya Kapoor in
   the app, Dec 20, 11:00 AM. The post was edited afterwards (now version 2),
   so it needs approval again." If the person who wrote the post also
   approved it, that is flagged.
2. **Approve version N** and **Request changes**, if you can review it.
3. **Did it go live?** One row per platform with its status, the version
   that went out, a link to the live post, or the error.
4. **Compare versions**: pick any two versions to see the words added and
   removed. It opens on "approved version → current version", so you can
   see exactly what changed after sign-off.
5. **Timeline**: every event, newest first, with who did it, through which
   channel, the version, and any note.

![A post's history: the approval banner, platform status, the difference between the approved and current versions, and the timeline](images/approvals-history.png)

Calendar cards also show a badge when a post was **edited after approval**
or has **changes requested**, so you can spot them while planning.

## Customer approval with share links

When you share a plan from the calendar (**Share**), the customer sees the
version number on each post. Their **Approve** or **Request changes** is
recorded against that version, with the name they typed and the share link
they used. If your team edits the post while the customer has the page open,
their click is refused with "This post changed" and a **Reload** button, so a
customer never approves text they didn't see. If they approved an older
version, the page tells them the post has changed since.

![On a phone: the Approvals page, a post's history, and the customer share page](images/approvals-mobile.png)

## What gets recorded

| Event | When |
|---|---|
| Created | A post is created (version 1). |
| Edited | The text, title, media, platforms or per-platform text change (new version). |
| Sent for approval | A post starts waiting for approval. |
| Approved | Someone approves a version. |
| Changes requested | Someone sends it back, with a note. |
| Rejected | Someone rejects it, with a reason. The post is cancelled. |
| Approval reset by an edit | An approved post was edited, so the approval no longer counts. |
| Rescheduled | The scheduled time changed (from → to). |
| Publish blocked | Publishing was stopped because the current version isn't approved. |
| Published | A platform accepted the post (with the link). |
| Publish failed | A platform refused it (with the reason). |

For each event the log keeps: the time, the workspace, the post, the version,
the person (or "System"), the channel (in the app, via share link, via agency
request, or system), the share link's label, the platform and the note.
Changing only a post's internal title creates a version but keeps the
approval, because the title isn't published.

### Download the audit log

On **Approvals → Audit log**, choose a date range (up to 92 days) and
**Download CSV**. The file opens in Excel, Numbers or Google Sheets and has
these columns: time, workspace, post id, post title, version, event, actor,
via, share link, platform, note, link. Agencies and admins can download one
customer or all of them. Cells that start with `=`, `+`, `-` or `@` are
escaped so a spreadsheet won't treat them as formulas.

![The Audit log tab with the date range and Download CSV](images/approvals-audit-export.png)

## Good to know

- **The log is append-only in the app.** Events can't be edited or deleted
  through Social Stats. It isn't tamper-proof against someone with direct
  database access, so for strict compliance, download the CSV regularly and
  store it somewhere read-only.
- **A share link approval records the name the customer typed**, plus which
  link they used. Share links aren't logins, so treat the name as what they
  told you; revoke links you no longer need.
- **Posts from before this feature** get "version 1" the first time they
  are saved after the upgrade, using what they looked like then. An earlier
  approval is attached to that version. Edits made before the upgrade were
  never recorded, so they can't be shown.
- **Who can approve:** anyone with access to the workspace in the app, plus
  customers through share links that allow feedback. Approving your own post
  is allowed but flagged in the history.
- **Legacy calendar posts** (the old single-platform calendar entries) don't
  have versions. Everything written in the composer or the new calendar does.

## For developers

All endpoints need a logged-in user and only return workspaces that user can
access.

| Endpoint | What it does |
|---|---|
| `POST /api/composer/posts/<id>/approve/` | Approve. Body: `revision` (the version you reviewed; `409 stale_revision` if it changed), `note`. |
| `POST /api/composer/posts/<id>/request_changes/` | Send back. Body: `note` (required), `revision`. |
| `POST /api/composer/posts/<id>/reject/` | Reject and cancel. Body: `reason` (required). |
| `GET /api/composer/posts/<id>/history/` | Approval state, versions, events and per-platform status. |
| `GET /api/approvals/tracker/?client_id=` | The lists on the Approvals page, with counts. |
| `GET/PUT /api/approvals/settings/?client_id=` | Read or change `requires_approval` for one workspace. The response includes `can_change`, and `moved_to_waiting` after turning it on. |
| `GET /api/approvals/audit-export/?client_id=&start=&end=` | The event log as CSV (dates `YYYY-MM-DD`, default the last 30 days, at most 92 days). |
| `POST /api/public/calendar-share/<token>/feedback/` | The share page's Approve / Request changes. Send `revision`. |

Calendar feed items (`GET /api/calendar/feed/`) include `revision` and
`approval_state` (`approved`, `approved_outdated`, `changes_requested`,
`pending`, `rejected`, `not_approved` or `none`).

How it works, in short: `PostRevision` stores a snapshot and a SHA-256 hash
of every version; `PostApprovalEvent` is the append-only log. A post may
publish only if its workspace doesn't require approval, or its approved
version is the current one **and** the content hash still matches. The
check runs when the scheduler picks the post up and again just before each
platform call, so an edit made while a post is queued still stops it. See
`backend/social_stats/post_audit.py` and the tests in
`backend/social_stats/tests/test_post_audit.py`.

Related: [Content calendar](CALENDAR.md) · [User guide](USER_GUIDE.md) ·
[Features](features.md)
