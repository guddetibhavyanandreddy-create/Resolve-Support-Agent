-- Human-friendly ids: ORD-1001, TKT-0001, RFD-0001
CREATE SEQUENCE order_seq START 1001;
CREATE SEQUENCE ticket_seq START 1;
CREATE SEQUENCE refund_seq START 1;

CREATE TABLE orders (
  id           text PRIMARY KEY DEFAULT 'ORD-' || nextval('order_seq'),
  phone        text NOT NULL,
  status       text NOT NULL CHECK (status IN ('processing', 'shipped', 'delivered', 'cancelled')),
  total_inr    integer NOT NULL CHECK (total_inr >= 0),
  placed_at    date NOT NULL,
  delivered_at date,
  cancelled_at date,
  eta          date,
  carrier      text,
  tracking_id  text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE order_items (
  id        bigserial PRIMARY KEY,
  order_id  text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  name      text NOT NULL,
  qty       integer NOT NULL CHECK (qty > 0),
  price_inr integer NOT NULL CHECK (price_inr >= 0)
);

CREATE TABLE tickets (
  id                text PRIMARY KEY DEFAULT 'TKT-' || lpad(nextval('ticket_seq')::text, 4, '0'),
  phone             text NOT NULL,
  category          text NOT NULL CHECK (category IN ('refund', 'delivery', 'product_issue', 'billing', 'other')),
  priority          text NOT NULL CHECK (priority IN ('low', 'normal', 'high')),
  subject           text NOT NULL,
  description       text NOT NULL,
  order_id          text REFERENCES orders(id),
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'escalated', 'resolved')),
  escalation_reason text,
  resolution        text,
  resolved_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ticket_events (
  id        bigserial PRIMARY KEY,
  ticket_id text NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  at        timestamptz NOT NULL DEFAULT now(),
  actor     text NOT NULL CHECK (actor IN ('customer', 'agent', 'admin', 'system')),
  note      text NOT NULL
);

CREATE TABLE refunds (
  id            text PRIMARY KEY DEFAULT 'RFD-' || lpad(nextval('refund_seq')::text, 4, '0'),
  phone         text NOT NULL,
  order_id      text NOT NULL REFERENCES orders(id),
  ticket_id     text NOT NULL REFERENCES tickets(id),
  amount_inr    integer NOT NULL CHECK (amount_inr >= 0),
  reason        text NOT NULL,
  status        text NOT NULL CHECK (status IN ('approved', 'pending_review', 'rejected')),
  decided_by    text CHECK (decided_by IN ('auto', 'admin')),
  decision_note text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  decided_at    timestamptz
);

-- Safety nets enforced by the database itself, even if two requests race:
-- one live refund per order, and one open ticket per order and category.
CREATE UNIQUE INDEX one_active_refund_per_order ON refunds (order_id) WHERE status <> 'rejected';
CREATE UNIQUE INDEX one_open_ticket_per_order_category ON tickets (order_id, category)
  WHERE order_id IS NOT NULL AND status <> 'resolved';

CREATE INDEX orders_phone_idx ON orders (phone);
CREATE INDEX tickets_phone_idx ON tickets (phone);
CREATE INDEX tickets_status_idx ON tickets (status);
CREATE INDEX ticket_events_ticket_idx ON ticket_events (ticket_id);
CREATE INDEX refunds_phone_idx ON refunds (phone);

-- Remembers which phone numbers already received demo orders (DEMO_MODE).
CREATE TABLE demo_seeded (phone text PRIMARY KEY);

-- Supabase exposes the public schema through a public REST API.
-- Row Level Security with no policies means that API can read nothing.
-- Our backend connects as the database owner, which is unaffected.
ALTER TABLE orders        ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items   ENABLE ROW LEVEL SECURITY;
ALTER TABLE tickets       ENABLE ROW LEVEL SECURITY;
ALTER TABLE ticket_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE refunds       ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_seeded   ENABLE ROW LEVEL SECURITY;
