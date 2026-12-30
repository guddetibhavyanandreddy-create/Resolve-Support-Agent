<p align="center">
  <img src="apps/dashboard/public/favicon.svg" width="72" alt="ResolveAI logo">
</p>

<h1 align="center">ResolveAI</h1>

A WhatsApp customer support agent that answers questions, handles orders and refunds within set rules, and lets a human take over.

## Overview

![ResolveAI overview dashboard](docs/screenshots/overview.png)

## What it does

- Answers customer questions using FAQs stored in the codebase.
- Looks up orders and their delivery status.
- Checks refund eligibility and cancellation rules before acting.
- Creates support tickets and routes cases that need human review.
- Saves WhatsApp conversations and messages in the database for the dashboard.
- Lets a human take over a conversation, reply to the customer, and hand it back to the bot.

## Conversations and human takeover

![ResolveAI conversations page](docs/screenshots/conversations.png)

The conversation list and full chat view let support staff review message history.

![ResolveAI human takeover view](docs/screenshots/takeover.png)

When human takeover is active, the bot pauses replies for that conversation. A support agent can send a WhatsApp reply or hand the conversation back to the bot.

## How it works

```mermaid
flowchart LR
  W[Customer on WhatsApp] --> M[WhatsApp Cloud API]
  M --> H[Webhook]
  H --> V[Verify signature and deduplicate inbound message]
  V --> DB[(Postgres database)]
  DB --> T{Human takeover active?}
  T -->|Yes| Q[Save inbound message for human]
  T -->|No| A[AI agent]
  A --> K[FAQ knowledge in code]
  A --> O[Order, refund, cancellation and ticket tools]
  O <--> DB
  A --> S[Save bot reply]
  S --> M
  Q --> D[Dashboard via protected admin API]
  D -->|Human reply| DB
  D -->|Send reply| M
  D -->|Hand back| T
```

## Engineering details

- **Webhook signatures:** the API checks the WhatsApp HMAC signature against the raw request body when `WA_APP_SECRET` is configured. The check is skipped when that setting is absent.
- **Duplicate messages:** inbound WhatsApp message IDs have a database uniqueness constraint and are claimed atomically to prevent duplicate processing.
- **AI time limits and retries:** an individual model call has an 18-second timeout. The agent has a 38-second deadline, and a webhook has a 55-second deadline. The application allows at most two retries of a model call; provider SDK retries are disabled. A configured `LLM_FALLBACK_MODEL` is tried after a primary-model 503 or timeout. Tool actions are not repeated as part of model retries.
- **Refund and cancellation rules:** only delivered orders within the seven-day refund window are eligible. One active refund per order is allowed. Auto-approval is bounded by a per-refund limit and a rolling 30-day customer limit. Orders can only be cancelled before shipment.
- **Phone privacy:** phone numbers are masked in logs and in the dashboard conversation list.
- **Row-level security:** migrations enable row-level security on application and conversation tables. The repository does not define SQL policies for those tables.

## Tech stack

- Node.js and TypeScript
- Express API
- LangGraph and LangChain for the agent and tools
- PostgreSQL (including Supabase-compatible connections); PGlite for isolated API tests
- WhatsApp Cloud API
- React and Vite dashboard
- Vitest for API and dashboard tests
- Model integrations for Google Gemini, Anthropic, and an NVIDIA-compatible OpenAI endpoint

## Run it locally

### Requirements

- Node.js and npm
- PostgreSQL connection details for the API
- A model provider credential
- WhatsApp Cloud API credentials and a publicly reachable webhook tunnel to test real WhatsApp messages

The repository does not declare supported Node.js or npm version ranges. Automated API tests use PGlite and fakes, so they do not require a live database, model provider, or WhatsApp connection.

### Install and configure the API

There is no root package manifest; install dependencies in each app directory.

```powershell
cd apps/api
npm install
Copy-Item .env.example .env
```

Set the required database, model-provider, admin, and WhatsApp values in `apps/api/.env`, using the variable names documented in `apps/api/.env.example`. Do not commit `.env`.

Apply database migrations and start the API:

```powershell
npm run migrate
npm run dev
```

The development API listens on port 3000.

### Start the dashboard

In another terminal, from the repository root:

```powershell
cd apps/dashboard
npm install
npm run dev
```

Open the Vite URL shown in the terminal. Sign in through the dashboard with the admin key configured for the API.

### Connect WhatsApp

1. Configure a Meta app with the WhatsApp Cloud API and obtain its required credentials.
2. Start a tunnel to local port 3000, for example with `ngrok http 3000`.
3. In the Meta webhook configuration, use your tunnel's public URL followed by `/webhook`, set the same verification token as `WA_VERIFY_TOKEN`, and subscribe to `messages`.
4. Configure the WhatsApp credentials and app secret in `apps/api/.env`, then send a message to the configured test number.

Meta account setup, credentials, and tunnel URLs are specific to your environment and are not included here.

## Tests

From `apps/api`:

```powershell
npm test -- --maxWorkers=1 --isolate=false
```

From `apps/dashboard`:

```powershell
npm test
```

Latest local test runs:

- API: 85 passed, 2 todo (12 test files).
- Dashboard: 20 passed (3 test files).

The API command uses one worker without per-file isolation to avoid contention while the PGlite test databases are initialized.

## Known limits

- There is a small race if takeover begins after the webhook's final takeover check but before a bot reply is sent.
- FAQs are stored in code and searched by keyword; there is no FAQ management screen.
- Takeover records whether it is active, but does not record who changed it or when.
- The application has no multi-business or tenant support.
- Two API tests are marked todo: confirmation before refund/cancellation actions, and per-phone rate limiting.

## Next steps

- Add FAQ management to the dashboard.
- Choose and configure production hosting.
- Add support for multiple businesses.

## Details not verified in the repository

- The supported Node.js and npm version ranges are not declared.
- Production hosting requirements and deployment configuration are not specified.
