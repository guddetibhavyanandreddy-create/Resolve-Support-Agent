import { DomainError } from "./errors.js";
import { addDays, daysBetween, localNow } from "./time.js";

export type OrderStatus = "processing" | "shipped" | "delivered" | "cancelled";

export interface OrderItem {
  name: string;
  qty: number;
  priceInr: number;
}

export interface Order {
  id: string;
  phone: string;
  items: OrderItem[];
  totalInr: number;
  status: OrderStatus;
  placedAt: string; // YYYY-MM-DD
  deliveredAt?: string;
  cancelledAt?: string;
  eta?: string;
  carrier?: string;
  trackingId?: string;
}

export const REFUND_WINDOW_DAYS = 7;

export class OrderRepo {
  private orders: Order[] = [];
  private seq = 1001;
  private seeded = new Set<string>();

  constructor(private tz = "Asia/Kolkata") {}

  add(order: Omit<Order, "id" | "totalInr">): Order {
    const totalInr = order.items.reduce((sum, i) => sum + i.qty * i.priceInr, 0);
    const created: Order = { ...order, id: `ORD-${this.seq++}`, totalInr };
    this.orders.push(created);
    return created;
  }

  /** Demo mode: give each new WhatsApp number a few realistic orders to talk about. */
  ensureDemoData(phone: string, now = new Date()): void {
    if (this.seeded.has(phone)) return;
    this.seeded.add(phone);
    const today = localNow(now, this.tz).date;
    this.add({
      phone, status: "delivered", placedAt: addDays(today, -8), deliveredAt: addDays(today, -3),
      items: [{ name: "Wireless Earbuds", qty: 1, priceInr: 2499 }],
    });
    this.add({
      phone, status: "shipped", placedAt: addDays(today, -2), eta: addDays(today, 2),
      carrier: "BlueDart", trackingId: `BD${this.seq}7731`,
      items: [{ name: "USB-C Hub", qty: 1, priceInr: 1799 }, { name: "Phone Case", qty: 2, priceInr: 499 }],
    });
    this.add({
      phone, status: "delivered", placedAt: addDays(today, -24), deliveredAt: addDays(today, -20),
      items: [{ name: "Mechanical Keyboard", qty: 1, priceInr: 4999 }],
    });
    this.add({
      phone, status: "delivered", placedAt: addDays(today, -5), deliveredAt: addDays(today, -2),
      items: [{ name: "Smart Watch", qty: 1, priceInr: 5999 }],
    });
    this.add({
      phone, status: "processing", placedAt: addDays(today, -1),
      items: [{ name: "Yoga Mat", qty: 1, priceInr: 1299 }],
    });
  }

  listForPhone(phone: string): Order[] {
    return this.orders.filter((o) => o.phone === phone);
  }

  /** Same error for "missing" and "not yours" so order ids can't be probed. */
  get(id: string, phone: string): Order {
    const order = this.orders.find((o) => o.id === id.toUpperCase() && o.phone === phone);
    if (!order) throw new DomainError(`No order ${id} found for this customer.`, 404);
    return order;
  }

  /** Only orders that have not shipped can be cancelled. */
  cancel(id: string, phone: string, now = new Date()): Order {
    const order = this.get(id, phone);
    if (order.status !== "processing") {
      throw new DomainError(
        order.status === "cancelled"
          ? `Order ${order.id} is already cancelled.`
          : `Order ${order.id} is ${order.status} and can no longer be cancelled. After delivery the return and refund process applies.`,
      );
    }
    order.status = "cancelled";
    order.cancelledAt = localNow(now, this.tz).date;
    return order;
  }

  refundEligibility(id: string, phone: string, now = new Date()): { eligible: boolean; reason: string } {
    const order = this.get(id, phone);
    if (order.status === "cancelled") return { eligible: false, reason: "The order was cancelled." };
    if (order.status !== "delivered" || !order.deliveredAt) {
      return { eligible: false, reason: `The order is ${order.status} and has not been delivered yet. Refunds apply after delivery.` };
    }
    const days = daysBetween(order.deliveredAt, localNow(now, this.tz).date);
    return days <= REFUND_WINDOW_DAYS
      ? { eligible: true, reason: `Delivered ${days} day(s) ago, within the ${REFUND_WINDOW_DAYS}-day refund window.` }
      : { eligible: false, reason: `Delivered ${days} days ago, outside the ${REFUND_WINDOW_DAYS}-day refund window.` };
  }
}
