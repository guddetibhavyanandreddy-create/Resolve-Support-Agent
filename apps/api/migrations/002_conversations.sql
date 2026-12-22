CREATE SEQUENCE conversation_seq START 1;

CREATE TABLE conversations (
  id               text PRIMARY KEY
                   DEFAULT 'CONV-' || lpad(nextval('conversation_seq')::text, 4, '0'),
  phone            text NOT NULL UNIQUE,
  last_message_at  timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE conversation_messages (
  id                  bigserial PRIMARY KEY,
  conversation_id     text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender              text NOT NULL CHECK (sender IN ('customer', 'bot', 'human')),
  text                text NOT NULL,
  wa_message_id       text,
  status              text NOT NULL,
  attempt_count       integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  processing_started_at timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT valid_conversation_message_status CHECK (
    (sender = 'customer' AND status IN ('received', 'processing', 'processed', 'failed'))
    OR
    (sender IN ('bot', 'human') AND status IN ('pending', 'sent', 'failed'))
  )
);

CREATE UNIQUE INDEX one_inbound_whatsapp_message
  ON conversation_messages (wa_message_id)
  WHERE sender = 'customer' AND wa_message_id IS NOT NULL;

CREATE INDEX conversation_messages_conversation_created_idx
  ON conversation_messages (conversation_id, created_at);

CREATE INDEX conversation_messages_inbound_status_idx
  ON conversation_messages (status, processing_started_at)
  WHERE sender = 'customer';

CREATE INDEX conversations_last_message_idx
  ON conversations (last_message_at DESC);

ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversation_messages ENABLE ROW LEVEL SECURITY;
