// These mirror the JSON the admin API returns (apps/api/src/services).
export type TicketStatus = "open" | "escalated" | "resolved";
export type RefundStatus = "approved" | "pending_review" | "rejected";

export interface TicketEvent {
  at: string;
  actor: "customer" | "agent" | "admin" | "system";
  note: string;
}

export interface Ticket {
  id: string;
  phone: string;
  category: string;
  priority: string;
  subject: string;
  description: string;
  orderId?: string;
  status: TicketStatus;
  escalationReason?: string;
  resolution?: string;
  resolvedAt?: string;
  createdAt: string;
  events: TicketEvent[];
}

export interface Refund {
  id: string;
  phone: string;
  orderId: string;
  ticketId: string;
  amountInr: number;
  reason: string;
  status: RefundStatus;
  decidedBy?: "auto" | "admin";
  decisionNote?: string;
  createdAt: string;
  decidedAt?: string;
}

export interface Stats {
  tickets: { total: number; byStatus: Record<string, number>; byCategory: Record<string, number> };
  refunds: { byStatus: Record<string, number>; refundedInr: number; autoApproved: number; manuallyApproved: number };
  autoResolutionRate: number;
}

/** Actions that message the customer also report whether the WhatsApp message went out. */
export interface ActionResult {
  notified: boolean;
}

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
