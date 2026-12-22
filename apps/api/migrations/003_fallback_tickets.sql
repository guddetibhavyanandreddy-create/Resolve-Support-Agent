ALTER TABLE conversation_messages
  ADD COLUMN fallback_ticket_id text REFERENCES tickets(id) ON DELETE SET NULL;
