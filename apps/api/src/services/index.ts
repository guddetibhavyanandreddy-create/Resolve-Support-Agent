import { KnowledgeBase } from "./knowledge.js";
import { OrderRepo } from "./orders.js";
import { TicketRepo } from "./tickets.js";

export interface Services {
  orders: OrderRepo;
  tickets: TicketRepo;
  kb: KnowledgeBase;
}

export function createServices(tz: string): Services {
  return { orders: new OrderRepo(tz), tickets: new TicketRepo(), kb: new KnowledgeBase() };
}
