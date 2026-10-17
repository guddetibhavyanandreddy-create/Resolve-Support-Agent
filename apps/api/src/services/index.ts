import { KnowledgeBase } from "./knowledge.js";
import { OrderRepo } from "./orders.js";
import { RefundRepo } from "./refunds.js";
import { ResolutionService } from "./resolution.js";
import { TicketRepo } from "./tickets.js";

export interface Services {
  orders: OrderRepo;
  tickets: TicketRepo;
  refunds: RefundRepo;
  resolution: ResolutionService;
  kb: KnowledgeBase;
}

export function createServices(tz: string, autoRefundLimitInr?: number): Services {
  const orders = new OrderRepo(tz);
  const tickets = new TicketRepo();
  const refunds = new RefundRepo();
  return { orders, tickets, refunds, resolution: new ResolutionService(orders, tickets, refunds, autoRefundLimitInr), kb: new KnowledgeBase() };
}
