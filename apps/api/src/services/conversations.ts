import type { Db, Queryable } from "../db/client.js";
import type { Ticket, TicketRepo } from "./tickets.js";
export type ConversationSender = "customer" | "bot" | "human";
export type ConversationMessageStatus = "received" | "processing" | "processed" | "pending" | "sent" | "failed";

export interface Conversation {
  id: string;
  phone: string;
  humanTakeover: boolean;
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

  async ensureFallbackTicket(inboundMessageId: number, phone: string, text: string, tickets: TicketRepo, now = new Date()): Promise<Ticket> {
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ fallbackTicketId: string | null }>(
        `SELECT fallback_ticket_id AS "fallbackTicketId"
         FROM conversation_messages
         WHERE id = $1 AND sender = 'customer'
         FOR UPDATE`,
        [inboundMessageId],
      );
      if (!rows[0]) throw new Error("Cannot create follow-up ticket for a missing inbound message");
      if (rows[0].fallbackTicketId) return tickets.getById(rows[0].fallbackTicketId, tx);

      const openTicket = (await tickets.listForPhone(phone, tx)).find((ticket) => ticket.status !== "resolved");
      let ticket: Ticket;
      if (openTicket) {
        await tickets.addEvent(
          openTicket.id,
          "system",
          "The assistant could not complete a customer message; human follow-up is needed.",
          now,
          tx,
        );
        ticket = await tickets.getById(openTicket.id, tx);
      } else {
        ticket = await tickets.create(
          {
            phone,
            category: "other",
            priority: "normal",
            subject: "Assistant follow-up required",
            description: `The assistant could not complete this request. Customer message: ${text.slice(0, 1000)}`,
          },
          now,
          "system",
          tx,
        );
      }

      await tx.query(
        `UPDATE conversation_messages SET fallback_ticket_id = $2, updated_at = $3 WHERE id = $1`,
        [inboundMessageId, ticket.id, now.toISOString()],
      );
      return ticket;
    });
  }

  async claimInbound(phone: string, waMessageId: string, text: string, now = new Date(), timeoutMs = 5 * 60 * 1000): Promise<{ claimed: boolean; conversationId: string; messageId?: number }> {
    const time = now.toISOString();
    const cutoff = new Date(now.getTime() - timeoutMs).toISOString();
    const { rows } = await this.db.query<{ id: number; conversationId: string }>(
      `WITH conversation AS (
         INSERT INTO conversations (phone, created_at, updated_at)
         VALUES ($1, $4, $4)
         ON CONFLICT (phone) DO UPDATE SET updated_at = EXCLUDED.updated_at
         RETURNING id
       )
       INSERT INTO conversation_messages
         (conversation_id, sender, text, wa_message_id, status, attempt_count, processing_started_at, created_at, updated_at)
       SELECT id, 'customer', $2, $3, 'processing', 1, $4, $4, $4
       FROM conversation
       ON CONFLICT (wa_message_id) WHERE sender = 'customer' AND wa_message_id IS NOT NULL
       DO UPDATE SET
         status = 'processing',
         attempt_count = conversation_messages.attempt_count + 1,
         processing_started_at = EXCLUDED.processing_started_at,
         updated_at = EXCLUDED.updated_at
       WHERE conversation_messages.status IN ('received', 'failed')
          OR (
            conversation_messages.status = 'processing'
            AND (
              conversation_messages.processing_started_at IS NULL
              OR conversation_messages.processing_started_at <= $5
            )
          )
       RETURNING id, conversation_id AS "conversationId"`,
      [phone, text, waMessageId, time, cutoff],
    );

    if (rows[0]) {
      await this.touch(rows[0].conversationId, now);
      return { claimed: true, conversationId: rows[0].conversationId, messageId: rows[0].id };
    }

    const existing = await this.db.query<{ id: number; conversationId: string }>(
      `SELECT id, conversation_id AS "conversationId"
       FROM conversation_messages
       WHERE sender = 'customer' AND wa_message_id = $1`,
      [waMessageId],
    );
    if (existing.rows[0]) {
      return { claimed: false, conversationId: existing.rows[0].conversationId, messageId: existing.rows[0].id };
    }

    throw new Error("Inbound claim was not returned and no matching message exists");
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

  async saveHumanMessage(conversationId: string, text: string, status: "pending" | "sent" | "failed" = "pending", now = new Date()) {
    return this.saveOutbound(conversationId, "human", text, undefined, status, now);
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
      `SELECT id, phone, human_takeover AS "humanTakeover",
              last_message_at AS "lastMessageAt", created_at AS "createdAt", updated_at AS "updatedAt"
       FROM conversations
       ORDER BY COALESCE(last_message_at, updated_at) DESC, created_at DESC`,
    );
    return rows.map((r) => ({
      id: r.id,
      phone: r.phone,
      humanTakeover: r.humanTakeover,
      lastMessageAt: r.lastMessageAt ?? undefined,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));
  }

  async get(conversationId: string): Promise<Conversation | undefined> {
    const { rows } = await this.db.query<any>(
      `SELECT id, phone, human_takeover AS "humanTakeover",
              last_message_at AS "lastMessageAt", created_at AS "createdAt", updated_at AS "updatedAt"
       FROM conversations
       WHERE id = $1`,
      [conversationId],
    );
    if (!rows[0]) return undefined;
    return {
      id: rows[0].id,
      phone: rows[0].phone,
      humanTakeover: rows[0].humanTakeover,
      lastMessageAt: rows[0].lastMessageAt ?? undefined,
      createdAt: rows[0].createdAt,
      updatedAt: rows[0].updatedAt,
    };
  }

  async getHumanTakeover(conversationId: string): Promise<boolean | undefined> {
    const { rows } = await this.db.query<{ active: boolean }>(
      `SELECT human_takeover AS active
       FROM conversations
       WHERE id = $1`,
      [conversationId],
    );
    return rows[0]?.active;
  }

  async setHumanTakeover(conversationId: string, active: boolean, now = new Date()): Promise<boolean> {
    const { rows } = await this.db.query<{ id: string }>(
      `UPDATE conversations
       SET human_takeover = $2, updated_at = $3
       WHERE id = $1
       RETURNING id`,
      [conversationId, active, now.toISOString()],
    );
    return rows.length > 0;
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
