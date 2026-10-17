# The database layer (Postgres on Supabase), explained

## Why a database

Before this, orders, tickets and chat memory lived in RAM and vanished on every restart. Postgres keeps them. **Supabase** is Postgres hosted for you, with a dashboard to browse your tables.

## The pieces

| Piece | File | What it does |
| --- | --- | --- |
| Connection string | `DATABASE_URL` in `.env` | Address + login of your database (Supabase "Session pooler" string) |
| Connection pool | `src/db/pgDb.ts` | Reuses a few open connections instead of opening one per request |
| Migrations | `migrations/001_init.sql`, `src/db/migrate.ts` | SQL that creates the tables. Each file runs once and is recorded, so it is safe to run again |
| Repositories | `src/services/orders.ts`, `tickets.ts`, `refunds.ts` | The only code that writes SQL |
| Business rules | `src/services/resolution.ts` | Refund limits, cancellation rules, in transactions |
| Agent memory | `src/db/connect.ts` | LangGraph's Postgres checkpointer, in its own `langgraph` schema |

## The tables

`orders`, `order_items`, `tickets`, `ticket_events` (the audit timeline), `refunds`, and `demo_seeded` (remembers which numbers already got demo orders).

## Four ideas worth understanding

1. **Transactions.** A refund touches tickets, refunds and events. Wrapped in one transaction, it either fully happens or fully rolls back. No half-finished refunds.
2. **Constraints as a safety net.** Two partial unique indexes make the *database* refuse a second live refund for one order, even if two requests arrive at the same moment. We tested exactly that race.
3. **Row Level Security (RLS).** Supabase exposes the `public` schema through a public REST API. RLS with no policies means that API can read nothing. Our server connects as the database owner, which is unaffected.
4. **Layers.** The agent never sees SQL. It calls tools, tools call services, services call repositories. That is why swapping RAM for Postgres did not change the agent.

## How the tests work

Tests run against **PGlite**, a real Postgres engine that runs inside Node. No server or internet needed, and the SQL behaves like production.

## Try these

1. Open Supabase, then Table Editor. After `npm run chat` and a refund request, watch rows appear in `refunds` and `tickets`.
2. Open SQL Editor and run `select * from ticket_events order by id desc limit 10;`
3. Run `npm run migrate` twice. The second time says the database is up to date.
4. Add `migrations/002_something.sql` with a new column and run `npm run migrate`.

## Next

Replace the admin API's in-code stats with SQL aggregates, and add a `customers` table with names and contact preferences.
