# WhatsApp Customer Support Agent

An AI support agent that lives inside WhatsApp. Customers message it like a person; it answers policy questions from a knowledge base, looks up orders, checks refund eligibility, opens support tickets, and hands off to a human agent when it should.

Built with **Node.js, Express, TypeScript, Claude (tool use) and the WhatsApp Cloud API**.

## What a conversation looks like

> **Customer:** my earbuds stopped working, can I get a refund?
> **Agent:** Sorry to hear that! Order ORD-1001 was delivered 3 days ago, so it's within our 7-day refund window. Want me to open a refund ticket?
> **Customer:** yes
> **Agent:** Done. Ticket TKT-0001 is open; our team reviews refund requests within 24 hours.

## Architecture

```mermaid
flowchart LR
  U[Customer on WhatsApp] --> M[Meta Cloud API]
  M -->|webhook| E[Express API]
  E --> S{Signature valid?\nDuplicate?\nRate limited?}
  S -->|ok| A[Agent loop]
  A <--> L[Claude + tools]
  A --> T[Tools - zod validated]
  T --> O[Orders]
  T --> K[Knowledge base]
  T --> TK[Tickets + human handoff]
  A -->|reply| M
```

## Agent tools

| Tool | Purpose |
| --- | --- |
| `search_faq` | Policy answers from the knowledge base |
| `list_my_orders`, `get_order` | Order status and tracking |
| `check_refund_eligibility` | 7-day refund window, enforced in code |
| `create_ticket` | Open a ticket (category, priority, linked order) |
| `list_my_tickets`, `get_ticket` | Ticket status |
| `escalate_to_human` | Flag a ticket for a human support agent |

## Design decisions

- **The model never owns identity.** The customer's phone number comes from the WhatsApp payload, not from tool arguments, so the model cannot read or modify anyone else's orders or tickets.
- **Policy lives in code, not the prompt.** Refund windows, duplicate-ticket blocking and open-ticket caps are enforced by services; the model gets the error back and adapts.
- **Every tool input is validated with zod**, and the tool JSON schemas are generated from those same definitions.
- **No existence leaks.** "Order not found" and "not your order" return the same message.
- **Webhook safety:** timing-safe HMAC signature check over the raw body, fast 200 ack, message-ID dedupe (Meta retries), per-user rate limit.
- **Bounded agent loop:** max 5 tool steps, history trimmed on safe boundaries, a graceful fallback, and failed LLM calls never corrupt stored history.
- **Testable by design:** the LLM and WhatsApp sender are injected, so the loop is tested with a scripted fake model.

## Project structure

```
apps/api/
  src/agent/      agent loop, tool definitions, system prompt
  src/services/   orders, tickets, knowledge base
  src/store/      history, dedupe, rate limit (in-memory, swappable)
  src/whatsapp/   webhook router, signature check, send client
  tests/          vitest
apps/dashboard/   planned React support console
```

## Run locally

```bash
cd apps/api
cp .env.example .env        # add ANTHROPIC_API_KEY
npm install
npm run chat                # talk to the agent in your terminal
npm run dev                 # start the webhook server on :3000
npm test
```

### Connect WhatsApp
1. Create a Meta developer app, add WhatsApp, and note the test number's `PHONE_NUMBER_ID` and an access token.
2. Run `ngrok http 3000`, set the webhook URL to `https://<id>.ngrok.app/webhook` with your `WA_VERIFY_TOKEN`, and subscribe to `messages`.
3. Fill `WA_ACCESS_TOKEN`, `WA_PHONE_NUMBER_ID`, `WA_APP_SECRET` in `.env` and message the test number.

## Roadmap

- [x] Agent loop, tools, validation, tests, CI
- [x] WhatsApp webhook with signature check, dedupe, rate limiting
- [x] Orders, refunds, tickets, FAQ search, human escalation
- [ ] Postgres (Prisma) replacing the in-memory stores
- [ ] BullMQ queue + ticket status notifications via template messages
- [ ] React support console (tickets, escalations, conversation traces)
- [ ] Embedding-based FAQ search
- [ ] Deployment + demo video

## Notes

Demo mode seeds sample orders for each new number; connect a real order system for production. Replies within 24h of a customer's message are free-form; messages you initiate (notifications) require pre-approved templates. Check Meta's current pricing before quoting costs.
