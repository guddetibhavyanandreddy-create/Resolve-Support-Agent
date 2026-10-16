# WhatsApp Booking Agent

An AI agent that lives inside WhatsApp and handles appointment workflows end to end: it answers questions, checks availability, books, lists and cancels appointments, and hands off to a human when it can't help. The demo business is a salon, but the workflow layer is swappable.

Built with **Node.js, Express, TypeScript, Claude (tool use) and the WhatsApp Cloud API**.

## Architecture

```mermaid
flowchart LR
  U[Customer on WhatsApp] --> M[Meta Cloud API]
  M -->|webhook| E[Express API]
  E --> S{Signature valid?\nDuplicate?\nRate limited?}
  S -->|ok| A[Agent loop]
  A <--> L[Claude + tools]
  A --> T[Booking tools\nzod-validated]
  T --> D[(Store)]
  A -->|reply| M
```

## Design decisions

- **The model never owns identity.** The customer's phone number comes from the WhatsApp payload, not from tool arguments, so the model cannot book or cancel on someone else's behalf.
- **Business rules live in code, not the prompt.** Slots, Sundays, past dates and double bookings are enforced by `BookingRepo`; the model gets the error back and corrects itself.
- **Every tool input is validated with zod**, and tool JSON schemas are generated from the same zod definitions.
- **Webhook safety:** HMAC signature check over the raw body (timing-safe), fast 200 ack, message-ID dedupe (Meta retries), per-user rate limit.
- **Bounded agent loop:** max 5 tool steps, history trimmed on safe boundaries, graceful fallback message and failed LLM calls never corrupt stored history.
- **Testable by design:** the LLM and WhatsApp sender are injected, so the agent loop is tested with a scripted fake model.

## Project structure

```
apps/api/
  src/agent/      agent loop, tool definitions, system prompt
  src/services/   booking rules
  src/store/      history, dedupe, rate limit (in-memory, swappable)
  src/whatsapp/   webhook router, signature check, send client
  tests/          vitest
apps/dashboard/   planned React admin panel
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
- [ ] Postgres (Prisma) replacing the in-memory store
- [ ] BullMQ queue + reminder template messages
- [ ] Human handoff flag
- [ ] React dashboard
- [ ] Deployment + demo video

## Notes

Replies within 24h of a customer's message are free-form; messages you initiate (reminders) require pre-approved templates. Check Meta's current pricing before quoting costs.
