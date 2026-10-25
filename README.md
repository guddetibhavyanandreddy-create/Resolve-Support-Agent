# ResolveAI: WhatsApp Customer Resolution Agent

An AI agent that lives inside WhatsApp and actually **resolves** customer complaints instead of just logging them. It answers policy questions, looks up orders, cancels unshipped orders, issues in-policy refunds on the spot, routes bigger decisions to a human, and keeps customers updated on WhatsApp.

Built with **Node.js, Express, TypeScript, LangGraph + LangChain, Postgres (Supabase) and the WhatsApp Cloud API**. The AI model is swappable: Claude, Google Gemini or NVIDIA-hosted open models. New to LangChain/LangGraph? Start with [docs/LANGCHAIN-LANGGRAPH-GUIDE.md](docs/LANGCHAIN-LANGGRAPH-GUIDE.md).

## What a conversation looks like

> **Customer:** my earbuds stopped working, can I get a refund?
> **Agent:** Sorry about that! Order ORD-1001 was delivered 3 days ago, so it's within our 7-day window. Shall I file the refund of Rs 2,499?
> **Customer:** yes
> **Agent:** Done. Your refund is approved and will reach your payment method in 5-7 business days. Ticket TKT-0001 is closed.

A Rs 5,999 smart-watch refund is different: the agent files it, tells the customer it needs team approval, and a support agent approves it through the admin API. The customer then gets a WhatsApp update.

## Architecture

```mermaid
flowchart LR
  U[Customer on WhatsApp] --> M[Meta Cloud API]
  M -->|webhook| E[Express API]
  E --> S{Signature valid?\nDuplicate?\nRate limited?}
  S -->|ok| G[LangGraph agent\nagent node and tools node]
  G <--> L[Claude]
  G --> R[Resolution service\nlimits enforced in code]
  R --> DB[(Postgres on Supabase\norders, tickets, refunds)]
  G -.->|conversation memory| DB
  G --> K[Knowledge base]
  G -->|reply| M
  AD[Support team] -->|Bearer key| ADM[Admin API]
  ADM --> R
  ADM -->|status update| M
```

## Agent tools

| Tool | Purpose |
| --- | --- |
| `search_faq` | Policy answers from the knowledge base |
| `list_my_orders`, `get_order` | Order status and tracking |
| `check_refund_eligibility` | 7-day refund window, enforced in code |
| `request_refund` | Auto-approves refunds up to the limit; larger ones escalate for human approval |
| `cancel_order` | Cancels orders that have not shipped |
| `create_ticket` | Delivery, product, billing and other issues |
| `list_my_tickets`, `get_ticket` | Ticket status and timeline |
| `escalate_to_human` | Flag a ticket for a human support agent |

## Admin API (support team)

All routes need `Authorization: Bearer <ADMIN_API_KEY>`; the API is disabled until the key is set.

| Route | Purpose |
| --- | --- |
| `GET /admin/tickets?status=` | List tickets (open, escalated, resolved) |
| `GET /admin/tickets/:id` | Ticket with full audit timeline |
| `POST /admin/tickets/:id/resolve` | Resolve and notify the customer |
| `GET /admin/refunds?status=` | List refunds (pending_review, approved, rejected) |
| `POST /admin/refunds/:id/approve` / `reject` | Human decision, customer notified |
| `GET /admin/stats` | Ticket and refund counts, refunded amount, auto-resolution rate |

## Design decisions

- **The model never owns identity.** The customer's phone number comes from the WhatsApp payload, not from tool arguments, so the model cannot read or change anyone else's orders, tickets or refunds.
- **Limits live in code, not the prompt.** Refund window, auto-approval ceiling, one refund per order, ticket caps and cancellation rules are enforced by `ResolutionService`. The model gets the error back and adapts.
- **Human-in-the-loop by design.** Anything above the auto-approval limit becomes an escalated ticket with an audit trail, and a human decision triggers a customer notification.
- **Postgres with real guarantees:** every resolution runs in a transaction, partial unique indexes make the database itself refuse duplicate refunds even under a race, and Row Level Security keeps Supabase's public API from reading any table. Conversation memory lives in a separate `langgraph` schema. See [docs/DATABASE.md](docs/DATABASE.md).
- **Audit timeline** on every ticket records who did what (agent, system, admin).
- **Every tool input is validated with zod**, and tool JSON schemas are generated from the same definitions.
- **No existence leaks.** "Order not found" and "not your order" return the same message.
- **Webhook safety:** timing-safe HMAC signature check over the raw body, fast 200 ack, message-ID dedupe, per-user rate limit.
- **Admin safety:** constant-time key comparison, notification failures never fail the admin action.
- **LangGraph state machine:** an agent node and a tools node with a conditional edge, a recursion limit as a step cap, per-customer memory via a checkpointer, and message trimming. A failed run resets that customer's thread so it can never be left half-finished.
- **Testable by design:** the LLM and WhatsApp sender are injected, so everything runs in tests with fakes (60 API tests against a real Postgres engine, plus 12 dashboard tests).

## Choosing the AI model

Set `LLM_PROVIDER` in `.env`; the agent graph is identical for all of them because LangChain gives every provider the same chat-model interface.

| `LLM_PROVIDER` | Key | Notes |
| --- | --- | --- |
| `gemini` | `GOOGLE_API_KEY` (free key from Google AI Studio) | Free tier is rate-limited; check your limits in AI Studio |
| `nvidia` | `NVIDIA_API_KEY` (from build.nvidia.com) | Open models via an OpenAI-compatible endpoint |
| `anthropic` | `ANTHROPIC_API_KEY` | Claude |

Use `LLM_MODEL` to override the default model name. Whatever you pick **must support tool calling**, and provider model names change often, so copy the current name from the provider's docs.

## Project structure

```
apps/api/
  src/agent/      LangGraph agent (graph.ts), tools, system prompt
  src/services/   orders, tickets, refunds, resolution rules, knowledge base
  src/admin/      support-team API
  src/db/         Postgres connection, migrations, LangGraph memory
  src/store/      webhook dedupe and rate limit (in-memory)
  migrations/     SQL schema, applied automatically on startup
  src/whatsapp/   webhook router, signature check, send client
  tests/          vitest + supertest
apps/dashboard/   React support console (tickets, refund approvals, stats)
```

## Run locally

```bash
cd apps/api
cp .env.example .env        # set DATABASE_URL (Supabase), LLM_PROVIDER + its key, ADMIN_API_KEY for /admin
npm install
npm run migrate             # optional: create/update tables (also runs on startup)
npm run chat                # talk to the agent in your terminal
npm run dev                 # start the server on :3000
npm test
```

Try the admin API:

```bash
curl -H "Authorization: Bearer $ADMIN_API_KEY" localhost:3000/admin/stats
```

### Test the WhatsApp pipeline without Meta
```bash
cd apps/api
npm run simulate -- --from 919876543210 "refund my earbuds"
```
This posts a Meta-shaped, correctly signed message to your running API. If `--from` is a number on your Meta recipient list, the agent's reply arrives on that real phone. Meta only delivers real inbound messages once the app is published or the WhatsApp account is subscribed to it, so the simulator is the quickest way to develop and to record a demo.

### Run the support console
```bash
cd apps/dashboard && npm install && npm run dev   # http://localhost:5173
```
Sign in with your `ADMIN_API_KEY`. See [apps/dashboard/README.md](apps/dashboard/README.md).

### Connect WhatsApp
1. Create a Meta developer app, add WhatsApp, and note the test number's `PHONE_NUMBER_ID` and an access token.
2. Run `ngrok http 3000`, set the webhook URL to `https://<id>.ngrok.app/webhook` with your `WA_VERIFY_TOKEN`, and subscribe to `messages`.
3. Fill `WA_ACCESS_TOKEN`, `WA_PHONE_NUMBER_ID`, `WA_APP_SECRET` in `.env` and message the test number.

## Roadmap

- [x] Agent loop, tools, validation, tests, CI
- [x] WhatsApp webhook with signature check, dedupe, rate limiting
- [x] Refunds with auto-approval limit, order cancellation, human escalation
- [x] Ticket audit timeline, admin API, customer notifications, stats
- [x] Agent rebuilt on LangGraph + LangChain
- [x] Postgres on Supabase: tables, migrations, transactions, RLS, persistent conversation memory
- [ ] LangGraph `interrupt()` for in-graph human approval of large refunds
- [ ] LangSmith tracing
- [ ] BullMQ queue, retries and template messages for notifications outside the 24h window
- [x] React support console on top of the admin API (apps/dashboard)
- [ ] Embedding-based FAQ search
- [ ] Deployment + demo video

## Notes

Demo mode seeds sample orders for each new number; connect a real order system for production. Free-form replies work within 24h of a customer's last message; notifications outside that window need pre-approved templates. Check Meta's current pricing before quoting costs.
