import type { Db, Queryable } from "../db/client.js";
export type ConversationSender = "customer" | "bot" | "human";
export type ConversationMessageStatus = "received" | "processing" | "processed" | "pending" | "sent" | "failed";

export interface Conversation {
  id: string;
  phone: string;
  lastMessageAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationMessage {
  id: number;
  conversationId: string;
  sender: ConversationSender;
  text: string;
  waMessageId?: string;
  status: ConversationMessageStatus;
  attemptCount: number;
  processingStartedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export class ConversationRepo {
  constructor(private db: Db) {}

  private async conversationForPhone(phone: string, now: Date, q: Queryable) {
    const { rows } = await q.query<{ id: string }>(
      `INSERT INTO conversations (phone, created_at, updated_at)
       VALUES ($1, $2, $2)
       ON CONFLICT (phone) DO UPDATE SET updated_at = EXCLUDED.updated_at
       RETURNING id`,
      [phone, now.toISOString()],
    );
    return rows[0].id;
  }

  async claimInbound(phone: string, waMessageId: string, text: string, now = new Date(), timeoutMs = 5 * 60 * 1000): Promise<{ claimed: boolean; conversationId: string; messageId?: number }> {
    return this.db.transaction(async (tx) => {
      const conversationId = await this.conversationForPhone(phone, now, tx);
      const inserted = await tx.query<{ id: number }>(
        `INSERT INTO conversation_messages
           (conversation_id, sender, text, wa_message_id, status, attempt_count, processing_started_at, created_at, updated_at)
         VALUES ($1, 'customer', $2, $3, 'received', 0, NULL, $4, $4)
         ON CONFLICT (wa_message_id) WHERE sender = 'customer' AND wa_message_id IS NOT NULL DO NOTHING
         RETURNING id`,
        [conversationId, text, waMessageId, now.toISOString()],
      );

      if (inserted.rows[0]) {
        const claimed = await tx.query<{ id: number }>(
          `UPDATE conversation_messages
           SET status = 'processing', attempt_count = 1, processing_started_at = $2, updated_at = $2
           WHERE id = $1 AND status = 'received'
           RETURNING id`,
          [inserted.rows[0].id, now.toISOString()],
        );
        if (claimed.rows[0]) await this.touch(conversationId, now, tx);
        return { claimed: Boolean(claimed.rows[0]), conversationId, messageId: claimed.rows[0]?.id };
      }

      const existing = await tx.query<{ id: number; status: string }>(
        `SELECT id, status
         FROM conversation_messages
         WHERE sender = 'customer'
           AND wa_message_id = $1
           AND sender = 'customer'
           AND wa_message_id IS NOT NULL`,
        [waMessageId],
      );
      const row = existing.rows[0];
      if (!row) return { claimed: false, conversationId };

      if (row.status === "received" || row.status === "failed") {
        const claimed = await tx.query<{ id: number }>(
          `UPDATE conversation_messages
           SET status = 'processing', attempt_count = attempt_count + 1, processing_started_at = $2, updated_at = $2
           WHERE id = $1 AND status IN ('received', 'failed')
           RETURNING id`,
          [row.id, now.toISOString()],
        );
        if (claimed.rows[0]) await this.touch(conversationId, now, tx);
        return { claimed: Boolean(claimed.rows[0]), conversationId, messageId: claimed.rows[0]?.id };
      }

      if (row.status === "processing") {
        const cutoff = new Date(now.getTime() - timeoutMs).toISOString();
        const claimed = await tx.query<{ id: number }>(
          `UPDATE conversation_messages
           SET status = 'processing', attempt_count = attempt_count + 1,
               processing_started_at = $3, updated_at = $3
           WHERE id = $1
             AND status = 'processing'
             AND (processing_started_at IS NULL OR processing_started_at <= $2)
           RETURNING id`,
          [row.id, cutoff, now.toISOString()],
        );
        if (claimed.rows[0]) await this.touch(conversationId, now, tx);
        return { claimed: Boolean(claimed.rows[0]), conversationId, messageId: claimed.rows[0]?.id };
      }

      return { claimed: false, conversationId, messageId: row.id };
    });
  }

  async markInbound(inboundMessageId: number, status: "processed" | "failed", now = new Date()) {
    await this.db.query(
      `UPDATE conversation_messages
       SET status = $2, processing_started_at = NULL, updated_at = $3
       WHERE id = $1 AND sender = 'customer'`,
      [inboundMessageId, status, now.toISOString()],
    );
  }

  async saveOutbound(conversationId: string, sender: "bot" | "human", text: string, waMessageId: string | undefined, status: "pending" | "sent" | "failed", now = new Date()) {
    const { rows } = await this.db.query<{ id: number }>(
      `INSERT INTO conversation_messages
         (conversation_id, sender, text, wa_message_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6)
       RETURNING id`,
      [conversationId, sender, text, waMessageId ?? null, status, now.toISOString()],
    );
    await this.touch(conversationId, now);
    return rows[0];
  }

  async saveOutboundForPhone(phone: string, sender: "bot" | "human", text: string, waMessageId: string | undefined, status: "pending" | "sent" | "failed", now = new Date()) {
    const { rows } = await this.db.query<{ id: string }>(
      `SELECT id FROM conversations WHERE phone = $1`,
      [phone],
    );
    if (!rows[0]) return undefined;
    return this.saveOutbound(rows[0].id, sender, text, waMessageId, status, now);
  }

  async updateOutboundStatus(messageId: number, status: "sent" | "failed", waMessageId: string | undefined, now = new Date()) {
    await this.db.query(
      `UPDATE conversation_messages
       SET status = $2, wa_message_id = COALESCE($3, wa_message_id), updated_at = $4
       WHERE id = $1 AND sender IN ('bot', 'human')`,
      [messageId, status, waMessageId ?? null, now.toISOString()],
    );
  }

  async list(): Promise<Conversation[]> {
    const { rows } = await this.db.query<any>(
      `SELECT id, phone, last_message_at AS "lastMessageAt", created_at AS "createdAt", updated_at AS "updatedAt"
       FROM conversations
       ORDER BY COALESCE(last_message_at, updated_at) DESC, created_at DESC`,
    );
    return rows.map((r) => ({
      id: r.id,
      phone: r.phone,
      lastMessageAt: r.lastMessageAt ?? undefined,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));
  }

  async get(conversationId: string): Promise<Conversation | undefined> {
    const { rows } = await this.db.query<any>(
      `SELECT id, phone, last_message_at AS "lastMessageAt", created_at AS "createdAt", updated_at AS "updatedAt"
       FROM conversations
       WHERE id = $1`,
      [conversationId],
    );
    if (!rows[0]) return undefined;
    return {
      id: rows[0].id,
      phone: rows[0].phone,
      lastMessageAt: rows[0].lastMessageAt ?? undefined,
      createdAt: rows[0].createdAt,
      updatedAt: rows[0].updatedAt,
    };
  }

  async messages(conversationId: string): Promise<ConversationMessage[]> {
    const { rows } = await this.db.query<any>(
      `SELECT id, conversation_id AS "conversationId", sender, text,
              wa_message_id AS "waMessageId", status, attempt_count AS "attemptCount",
              processing_started_at AS "processingStartedAt",
              created_at AS "createdAt", updated_at AS "updatedAt"
       FROM conversation_messages
       WHERE conversation_id = $1
       ORDER BY created_at ASC, id ASC`,
      [conversationId],
    );
    return rows.map((r) => ({
      id: r.id,
      conversationId: r.conversationId,
      sender: r.sender,
      text: r.text,
      waMessageId: r.waMessageId ?? undefined,
      status: r.status,
      attemptCount: r.attemptCount,
      processingStartedAt: r.processingStartedAt ?? undefined,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));
  }

  private async touch(conversationId: string, now: Date, q?: Queryable) {
    const queryable = q ?? this.db;
    await queryable.query(
      `UPDATE conversations
       SET last_message_at = GREATEST(COALESCE(last_message_at, $2), $2),
           updated_at = $2
       WHERE id = $1`,
      [conversationId, now.toISOString()],
    );
  }
}
