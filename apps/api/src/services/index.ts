import type { Db } from "../db/client.js";
import { KnowledgeBase } from "./knowledge.js";
import { OrderRepo } from "./orders.js";
import { RefundRepo } from "./refunds.js";
import { ResolutionService } from "./resolution.js";
import { TicketRepo } from "./tickets.js";
import { ConversationRepo } from "./conversations.js";

export interface Services {
  orders: OrderRepo;
  tickets: TicketRepo;
  refunds: RefundRepo;
  resolution: ResolutionService;
  kb: KnowledgeBase;
  conversations: ConversationRepo;
}

export function createServices(db: Db, tz: string, autoRefundLimitInr?: number): Services {
  const orders = new OrderRepo(db, tz);
  const tickets = new TicketRepo(db);
  const refunds = new RefundRepo(db);
  return { orders, tickets, refunds, resolution: new ResolutionService(db, orders, tickets, refunds, autoRefundLimitInr), kb: new KnowledgeBase(), conversations: new ConversationRepo(db) };
}
