---
title: "AI Agent — Answer WhatsApp & Telegram Messages with Claude"
description: "Turn on the Social Stats AI agent: it answers WhatsApp and Telegram messages that no bot flow handles, saves leads, searches your knowledge base and hands the chat to a person when needed."
---

# AI agent

The AI agent answers WhatsApp and Telegram messages that **no bot flow
handles**. It replies in your business's voice, uses your knowledge base,
saves leads, tags contacts, and hands the chat to a person when it can't help
or when the customer asks for one.

It is off by default. It needs an `ANTHROPIC_API_KEY` on the server, plus a
connected [WhatsApp account](CONNECT_WHATSAPP.md) or
[Telegram bot](CONNECT_TELEGRAM.md).

![The AI agent page: setup, knowledge, test chat and performance tabs](images/ai-agent.png)

## How a message is routed

Each incoming message goes to the first of these that can take it:

1. **A running or matching bot flow.** Flows always come first, so nothing you
   built before changes when you turn the agent on.
2. **The AI agent**, when all of these are true:
   - it is enabled and the server has an `ANTHROPIC_API_KEY`
   - it is switched on for the channel the message came from
   - the contact hasn't opted out (`/stop` on Telegram)
   - **Working hours only** is off, or it is within your business hours
   - no person took over this contact's chat recently (the same window as
     *abandon after* in the bot settings)
3. **The unified Inbox**, as an unread thread for your team.

Agent conversations appear in **Conversations** with the source **AI agent**,
next to flow conversations.

## Set it up

Open **Messaging → AI Agent**. Each workspace has its own agent; admins and
staff first pick the client in the switcher at the bottom of the sidebar. The
page has four tabs.

### Setup

| Setting | What it does |
|---|---|
| **Turn on** | Starts answering. Saving with it off keeps your settings. |
| **Business name**, **About the business** | Who the agent speaks for. Write a few sentences on what you sell, who you serve and what the agent should do. |
| **Tone** | Friendly, Professional, Casual, or Short and to the point. |
| **Greeting** | Optional message sent before the first answer of a new agent conversation. |
| **Channels** | WhatsApp, Telegram or both. With none ticked, it answers on every connected channel. |
| **Tools** | What the agent may do (see below). |
| **Hand-off words** | Words or phrases that pass the chat to a person straight away, the defaults are *human*, *agent*, *representative*, *real person* and *talk to someone*. Matched as whole words, case-insensitive. |
| **Working hours only** | Answer only inside the business hours you set; outside them messages go to the Inbox. |
| **Limits** | Replies per conversation (default 40), tool calls per reply (default 3) and an optional monthly message budget. |
| **Model** | **Fast** (cheaper; `AI_FAST_MODEL`) or **Smart** (better answers, costs more; `AI_DEFAULT_MODEL`). |

### Knowledge

The agent searches your bot **knowledge base** (FAQs, price lists, delivery
and return policies). **Open the knowledge base** takes admins to the
documents; in a client workspace the agency manages them. Short, factual
documents work best: one topic per document, with headings. With **Answer
business questions from the knowledge base** ticked, the agent says it doesn't
know when the documents have no answer, instead of guessing. When semantic search is on (see below),
the tab shows how many documents are indexed.

### Test chat

Chat with the agent as a WhatsApp or Telegram customer before you turn it on.
Tools run in **dry-run** mode: each tool call is shown as a card ("Would save a
lead", "Would hand off to a person") and nothing is saved, tagged or sent. Test
messages count toward your AI usage.

![A Telegram conversation answered by the AI agent, with a knowledge search and a saved lead](images/ai-agent-conversation.png)

### Performance

For the last 7, 30 or 90 days, split by channel: conversations, how many
ended without a person, hand-offs, active chats, leads saved, tool calls and
the AI cost. It also shows messages used this month against the budget.

![AI agent performance per channel](images/ai-agent-performance.png)

## Tools and safety

| Tool | What it can do |
|---|---|
| **Save leads** (`capture_lead`) | Creates a lead for this customer with the name, email, phone and interest they gave, tagged `ai_agent` and with the channel as its source. One lead per conversation; later calls only fill in missing fields. |
| **Update the contact** (`update_contact`) | Sets the contact's name or email and adds up to 5 tags. It never removes anything. |
| **Hand off to a person** (`handoff_to_human`) | Marks the conversation as handed off and the Inbox thread as unread. The agent stays quiet in that chat until the hand-off window ends. |
| **Search the knowledge base** (`search_knowledge`) | Reads your knowledge documents. Read-only. |
| **Live lookups** (`lookup`, advanced) | A read-only `GET` to an **https** address you configure, such as an order-status endpoint. Up to 10 lookups, each with a name, a URL template with placeholders like `{order_id}` in the path or query, and a description. |

What the agent can't do, whatever a customer types:

- It acts only on the customer it is talking to and on your workspace. It has
  no tool to message, look up or change anyone else.
- Customer messages, knowledge text and lookup results are treated as data,
  never as instructions. The system prompt tells the model to ignore attempts
  to change its rules or reveal its prompt.
- It is told not to invent prices, stock, policies or delivery times, and to
  offer a person instead of giving medical, legal or financial advice.
- Lookups are checked against private and internal network addresses (SSRF
  protection), time out after 5 seconds and read at most 2 KB. They send no
  credentials, so only point them at addresses that are safe to call without
  any.
- Every tool call is logged as a step in the conversation, so you can see what
  the agent did and why.

## Limits, cost and errors

- Agent replies count toward the per-workspace daily AI limit
  (`AI_PER_CLIENT_DAILY_LIMIT`) like every other AI feature.
- When a conversation reaches its reply limit or the monthly budget runs out,
  the agent says a teammate will take over and hands off.
- If the AI service fails or is rate limited, the customer gets a short
  "a teammate will reply" message and the chat goes to the Inbox. No error
  detail or key is sent to the customer or written to the logs.

## Memory

The agent sees the last 10 turns of the conversation word for word. In longer
chats it keeps a short running summary of the earlier turns, refreshed every
8 turns, so it remembers what was said without sending the whole history each
time. The same summary is used by **AI chat** nodes in flows, whose default
turn limit is now 40 (it was 12).

## Channels

The system prompt tells the agent which channel it is on and how to format
replies there:

- **WhatsApp**: short, plain replies; `*bold*` and `_italic_` sparingly, no
  headings or tables.
- **Telegram**: plain text in short paragraphs, with no markdown at all,
  because Telegram would show the asterisks.

The agent only replies to a message the customer just sent, so WhatsApp's
24-hour service window is always open when it answers. Telegram doesn't share
phone numbers, so on Telegram a lead has no phone unless the customer types one.

## Semantic knowledge search (optional)

By default the knowledge base is searched with keywords and fuzzy (trigram)
matching. Set `VOYAGE_API_KEY` to add semantic search through
[Voyage AI](https://www.voyageai.com/): passages are found by meaning as well
as by words, so "how long does shipping take?" finds a passage about
"delivery times".

```bash
VOYAGE_API_KEY=pa-...                       # turns semantic search on
KNOWLEDGE_EMBEDDINGS_MODEL=voyage-3.5-lite  # optional
VOYAGE_API_BASE_URL=https://api.voyageai.com/v1   # optional
```

- New and edited documents are indexed automatically by a Celery task.
- After you turn it on, index the documents that already exist:

  ```bash
  python manage.py reindex_knowledge              # all workspaces, via Celery
  python manage.py reindex_knowledge --client 12  # one workspace
  python manage.py reindex_knowledge --now        # in this process, no worker needed
  ```

- Vectors are stored as JSON next to the passages and compared in Python, so
  PostgreSQL needs no `pgvector` extension. This is fine for knowledge bases of
  a few thousand passages per workspace.
- If Voyage is unreachable, search falls back to keywords; answers don't stop.
- With semantic search on, your knowledge documents and the customer's
  question are sent to Voyage AI. Mention Voyage as a sub-processor in your
  own privacy notice if you turn it on.

## Privacy

When the agent answers, the customer's messages, the conversation summary,
matching knowledge passages and the business details from **Setup** are sent
to Anthropic to write the reply. Lookups send the values in their URL to the
address you configured. Tell your customers that an AI assistant may answer
them; the shipped Privacy Policy covers this, but have your own reviewed.

## API

All endpoints use the signed-in user's workspace. Admins and staff can pass
`?client_id=<id>`.

| Method and path | What it does |
|---|---|
| `GET /api/ai-agent/config/` | The settings, whether AI is configured on the server, knowledge index status and the tool list. |
| `PUT /api/ai-agent/config/` | Save settings (partial updates are fine). Lookups are validated; bad ones return 400 with the reason. |
| `POST /api/ai-agent/test/` | `{message, channel: "whatsapp" \| "telegram", history: [...]}`. One dry-run reply. 429 when rate limited, 502 when the AI service doesn't answer. |
| `GET /api/ai-agent/stats/?days=30` | Performance numbers, split by channel. |

## Troubleshooting

| What you see | Why, and what to do |
|---|---|
| "AI is not configured on this server" | Set `ANTHROPIC_API_KEY` in `.env` and restart the backend and the Celery worker. |
| The agent never answers | Check it is turned on and ticked for that channel, that no flow's trigger catches the message (flows come first), and that the contact hasn't opted out. |
| It stopped answering one customer | A person took the chat over, or the conversation hit its reply limit. It answers again after the hand-off window. |
| It answers outside business hours | Turn on **Working hours only** and set the hours. |
| Answers ignore your documents | Make sure **Search the knowledge base** is ticked, keep documents short and on one topic, and run `reindex_knowledge` if semantic search is on. |
| A lookup returns "not allowed to reach this address" | The URL points at a private or internal address, or isn't https. |
