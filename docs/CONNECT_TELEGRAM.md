---
title: "Connect a Telegram Bot — Bot Flows, Inbox & Deep Links"
description: "Run your Social Stats bot flows on Telegram next to WhatsApp: connect a bot from @BotFather, register the webhook, use deep links, and reply from the unified inbox."
---

# Connect a Telegram bot

Each workspace can connect **one Telegram bot**. The bot answers with the same
bot flows you build for WhatsApp, so a flow you already have works on Telegram
without changes. Messages the bot doesn't handle land in the unified **Inbox**,
where your team can reply.

The code lives in
[`telegram_service.py`](https://github.com/cbsshekhawat18-lab/social-stats-social-media-manager/blob/main/backend/social_stats/telegram_service.py) (the Bot API client and the sender used by the bot engine),
[`telegram_tasks.py`](https://github.com/cbsshekhawat18-lab/social-stats-social-media-manager/blob/main/backend/social_stats/telegram_tasks.py) (incoming updates) and
[`telegram_views.py`](https://github.com/cbsshekhawat18-lab/social-stats-social-media-manager/blob/main/backend/social_stats/telegram_views.py) (the API and the webhook).

## 1. Server setup (once per install)

Telegram sends updates to your server, so it needs a public **https** address.

In `backend/.env`:

| Variable | What to set |
|---|---|
| `BACKEND_PUBLIC_URL` | The public https address of the API, e.g. `https://api.example.com`. Telegram only accepts https webhooks. Without it the bot is saved but the webhook isn't registered, and the settings page says so. |
| `FIELD_ENCRYPTION_KEYS` or `WHATSAPP_ENCRYPTION_KEY` | Encrypts the bot token at rest, like WhatsApp keys (`WHATSAPP_ENCRYPTION_KEY` is used when set). Keep the key: tokens can't be read without it. |
| `TELEGRAM_API_BASE_URL` | Optional. Defaults to `https://api.telegram.org`. Change it only if you run a [local Bot API server](https://github.com/tdlib/telegram-bot-api). |

The **Celery worker** must be running: each update is saved and then processed
by the `process_telegram_update` task. Run `migrate` (0071) after upgrading.

## 2. Create a bot

1. In Telegram, open [@BotFather](https://t.me/BotFather) and send `/newbot`.
2. Choose a display name, then a username ending in `bot` (e.g. `acme_support_bot`).
3. BotFather replies with a **token** like `123456789:AA…`. Treat it like a
   password: anyone with it controls the bot.

Optional, in BotFather: `/setdescription`, `/setuserpic`, and `/setcommands`
with `start` and `stop` so users see them in the menu.

## 3. Connect it (per workspace)

Open **Messaging → Telegram bot**, paste the token and click **Connect**. The app:

- checks the token with Telegram (`getMe`) and shows the bot's `@username` and
  its `t.me` link;
- stores the token encrypted. It is never shown again or returned by the API;
- registers a webhook that belongs to this workspace only:
  `https://<BACKEND_PUBLIC_URL>/api/telegram/webhook/<key>/`, with a secret
  that Telegram sends back in the `X-Telegram-Bot-Api-Secret-Token` header on
  every delivery. Deliveries without the right secret are refused.

A bot can be connected to **one workspace only**. Connecting a different token
replaces the bot and creates a new webhook address and secret.

From the same page: **Test** asks Telegram for the bot and the webhook status;
**Re-register webhook** sets the webhook again (use it after changing
`BACKEND_PUBLIC_URL`); **Disconnect** removes the webhook and the token.
Contacts and conversations are kept.

## 4. Run flows on Telegram

Published flows run on every channel unless you limit them. When you publish
a flow, **Runs on** has a WhatsApp and a Telegram checkbox; untick one to keep
the flow to the other channel. It is saved as `trigger_config.channels`
(no list = all channels). Click-to-WhatsApp ad flows only run on WhatsApp.

### Behaviour

| Feature | On Telegram |
|---|---|
| Text, images, videos, documents | Sent as Telegram messages. Text over 4096 characters is split; captions over 1024 characters follow as a text message. Media must be a URL (an uploaded WhatsApp media id can't be sent to Telegram). |
| Buttons and lists | Shown as tappable buttons under the message. After a tap the buttons are removed and the tap goes to the flow like a WhatsApp button reply. Typing the button's title also works. |
| Ask for location | A one-time "share location" keyboard button. |
| Templates (Send Template, fallback templates) | The template's header, body and footer are filled in and sent as text; URL buttons become link buttons. No Meta approval is involved. |
| 24-hour window | None. Telegram has no service window, so free-form messages and fallbacks always go out. |
| Leads | Captured with `source_channel = telegram`. Telegram doesn't share phone numbers, so the phone is empty unless the flow asks for it. |
| Contacts | Stored with the channel `telegram` (`phone` is `tg:<chat id>` internally). They don't appear in WhatsApp contacts, lists, campaigns or the WhatsApp inbox. |
| Groups and channels | Ignored. The bot only answers private chats. |
| Users who block the bot | The contact is marked opted out on the next failed send. |

### Test a flow as a Telegram user

In the flow editor, open **Test mode** and pick **Simulate as → Telegram**.
Choose one of your Telegram contacts (someone who has messaged the bot); the
test run sends real messages to that chat, with Telegram's buttons and
formatting. A flow limited to WhatsApp, or a click-to-WhatsApp ad flow, can only
be simulated as WhatsApp.

![Flow editor test mode simulating a Telegram customer](images/flow-test-telegram.png)

Each flow card in **Bot flows** shows where it **Runs on**, and the node
inspector notes how a node behaves on Telegram (for example, templates go out as
text and *Wait* has no 24-hour window).

### AI agent on Telegram

The [AI agent](AI_AGENT.md) answers Telegram messages that no flow handles,
just as on WhatsApp. Tick **Telegram** under **Channels** in
**Messaging → AI Agent**. On Telegram it writes plain text (no markdown) and,
because Telegram doesn't share phone numbers, a lead it saves has no phone
unless the customer types one.

### Deep links

Share `https://t.me/<your_bot>?start=CODE` (letters, digits, `_` and `-`, up to
64 characters). When someone opens it, Telegram sends `/start CODE`, which the
bot treats like a **link referral**: a flow with the **Link referral** trigger
and the code `CODE` starts. Use different codes per campaign or landing page.

### Telegram across the app

- **Contacts** has a **Telegram** tab (`?channel=telegram`) with each
  contact's name and @username. Import, lists and the 24-hour column stay on
  the WhatsApp tab.

  ![Contacts, Telegram tab](images/contacts-telegram.png)

- **Conversations**, **Leads**, the **Hand-off queue** and **Analytics** have a
  channel filter, and show a Telegram badge with the contact's name instead of
  the internal `tg:` id.
- The **Messaging overview** and the client dashboard show today's
  conversations, leads and waiting hand-offs per channel, with a connect button
  for a channel that isn't set up.
- **Settings → Accounts** and onboarding show whether WhatsApp and Telegram are
  connected.
- Campaigns, templates, lists and click-to-WhatsApp ads are marked
  **WhatsApp only**.

![Bot conversations with WhatsApp and Telegram badges and a channel filter](images/bot-conversations-channels.png)

### Opt-out

- `/stop` opts the user out: running flows end, the bot replies once to
  confirm, and nothing more is sent by the bot. Their messages still arrive in
  the Inbox as unread, so a person can answer.
- `/start` opts them back in.

### Inbox

Every message from the user and every bot reply is copied to the unified
**Inbox** (platform **Telegram**), one thread per chat. A thread is marked unread
and the `message.received` event fires only when no flow handled the message.
Replies typed in the Inbox are sent through the bot.

## Known limitations

Read these before you rely on the Telegram channel:

- **Users must message the bot first.** Telegram bots can't start a chat, so
  there are no Telegram campaigns or broadcasts; campaigns stay WhatsApp only.
  Share the bot's `t.me` link or a deep link to get people talking to it.
- **No phone numbers.** Telegram doesn't share them, so Telegram leads have an
  empty phone unless your flow asks for one.
- **Incoming photos and files aren't downloaded.** The inbox shows them as
  `[photo]`, `[document]`, … with their caption; open Telegram to see the file.
- **Outgoing media must be a public URL.** Media uploaded as a WhatsApp media id
  can't be sent to Telegram.
- **Private chats only.** Groups and channels are ignored.
- **One bot per workspace**, and a bot belongs to one workspace.
- **The page acts on your own workspace.** Like the WhatsApp pages, the
  Telegram page uses the workspace of the signed-in user. Admins, staff and
  agency users who manage other workspaces should connect the bot while signed
  in as a member of that workspace (admins and staff can also call the API
  with `?client_id=<id>`).
- **Requirements:** an **https** `BACKEND_PUBLIC_URL`, a running **Celery
  worker**, the encryption key that already protects WhatsApp keys (losing it
  means reconnecting every bot), and `migrate` 0071.

## 5. API

All endpoints except the webhook need a signed-in user and act on that user's
workspace.

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/telegram/bot/` | `{"connected": bool, "bot": {...}}`. Never includes the token or webhook secret. |
| `POST` | `/api/telegram/bot/` | `{"token": "..."}` — connect (201) or replace (200). 400 bad token, 409 bot used by another workspace, 502 Telegram unreachable. |
| `DELETE` | `/api/telegram/bot/` | Disconnect (204). |
| `POST` | `/api/telegram/bot/test/` | Checks the token and webhook: `{"ok", "bot", "webhook": {"registered", "pending_updates", "last_error"}}`. |
| `POST` | `/api/telegram/bot/refresh_webhook/` | Registers the webhook again. 400 with `last_error` if Telegram refuses. |
| `POST` | `/api/telegram/webhook/<key>/` | Called by Telegram only. 404 unknown bot, 403 wrong secret. Repeated `update_id`s are ignored. |

Telegram also works with the bot endpoints:

| Method | Path | What it does |
|---|---|---|
| `POST` | `/api/bot-flows/<id>/test/` | `{"channel": "telegram", "contact_id": 12}` runs a test against one of your Telegram contacts. Without `channel` it is the WhatsApp test (`{"phone": "..."}`). |
| `GET` | `/api/bot-conversations/`, `/api/leads/`, `/api/whatsapp/contacts/` | `?channel=telegram` (or `whatsapp`) filters by channel. |
| `GET` | `/api/bot-flows/` | Each flow has `channels`: where it runs. |
| `GET` | `/api/dashboard/today/` | `messaging.by_channel` has today's numbers per channel. |

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Webhook not registered: set BACKEND_PUBLIC_URL…" | Set `BACKEND_PUBLIC_URL` to your public https address, restart, then **Re-register webhook**. |
| "Telegram rejected this token" | Copy the token again from @BotFather (`/mybots` → your bot → API Token). If you revoked it, use the new one. |
| "…is already connected to another workspace" | Disconnect it there first, or create another bot. |
| The bot never answers | **Test** the bot: is the webhook registered, and does Telegram report an error? Check the Celery worker is running. Check a flow is published whose **Runs on** includes Telegram. In a group the bot stays silent by design. |
| Test shows pending updates growing | Telegram can't reach the webhook. Check the address is reachable from the internet over https with a valid certificate. |
| Messages show in the Inbox but the bot is silent | The user sent `/stop`, or no published flow matched the message. |
| An image node fails on Telegram | Its media is a WhatsApp media id. Use a public URL instead. |
