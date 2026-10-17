import { randomInt } from "node:crypto";
import { withTx, type Db, type Queryable } from "../db/client.js";
import { DomainError } from "./errors.js";
import { clean } from "./rows.js";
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

const SELECT = `
  SELECT o.id, o.phone, o.status, o.total_inr AS "totalInr",
         to_char(o.placed_at, 'YYYY-MM-DD') AS "placedAt",
         to_char(o.delivered_at, 'YYYY-MM-DD') AS "deliveredAt",
         to_char(o.cancelled_at, 'YYYY-MM-DD') AS "cancelledAt",
         to_char(o.eta, 'YYYY-MM-DD') AS eta,
         o.carrier, o.tracking_id AS "trackingId",
         COALESCE(json_agg(json_build_object('name', i.name, 'qty', i.qty, 'priceInr', i.price_inr) ORDER BY i.id)
                  FILTER (WHERE i.id IS NOT NULL), '[]'::json) AS items
  FROM orders o LEFT JOIN order_items i ON i.order_id = o.id`;

export class OrderRepo {
  constructor(
    private db: Db,
    private tz = "Asia/Kolkata",
  ) {}

  private async select(q: Queryable, where: string, params: unknown[]): Promise<Order[]> {
    const { rows } = await q.query(`${SELECT} ${where} GROUP BY o.id ORDER BY length(o.id), o.id`, params);
    return rows.map((r) => clean<Order>(r));
  }

  async add(order: Omit<Order, "id" | "totalInr">, q?: Queryable): Promise<Order> {
    const totalInr = order.items.reduce((sum, i) => sum + i.qty * i.priceInr, 0);
    return withTx(this.db, q, async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO orders (phone, status, total_inr, placed_at, delivered_at, cancelled_at, eta, carrier, tracking_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [order.phone, order.status, totalInr, order.placedAt, order.deliveredAt ?? null, order.cancelledAt ?? null, order.eta ?? null, order.carrier ?? null, order.trackingId ?? null],
      );
      const id = rows[0].id;
      for (const item of order.items) {
        await tx.query("INSERT INTO order_items (order_id, name, qty, price_inr) VALUES ($1, $2, $3, $4)", [id, item.name, item.qty, item.priceInr]);
      }
      return (await this.select(tx, "WHERE o.id = $1", [id]))[0];
    });
  }

  /** Demo mode: give each new WhatsApp number a few realistic orders to talk about (once per number). */
  async ensureDemoData(phone: string, now = new Date()): Promise<void> {
    await this.db.transaction(async (tx) => {
      const { rows } = await tx.query("INSERT INTO demo_seeded (phone) VALUES ($1) ON CONFLICT DO NOTHING RETURNING phone", [phone]);
      if (!rows.length) return; // already seeded
      const today = localNow(now, this.tz).date;
      const base = { phone };
      await this.add({ ...base, status: "delivered", placedAt: addDays(today, -8), deliveredAt: addDays(today, -3), items: [{ name: "Wireless Earbuds", qty: 1, priceInr: 2499 }] }, tx);
      await this.add({ ...base, status: "shipped", placedAt: addDays(today, -2), eta: addDays(today, 2), carrier: "BlueDart", trackingId: `BD${randomInt(100000, 999999)}7731`, items: [{ name: "USB-C Hub", qty: 1, priceInr: 1799 }, { name: "Phone Case", qty: 2, priceInr: 499 }] }, tx);
      await this.add({ ...base, status: "delivered", placedAt: addDays(today, -24), deliveredAt: addDays(today, -20), items: [{ name: "Mechanical Keyboard", qty: 1, priceInr: 4999 }] }, tx);
      await this.add({ ...base, status: "delivered", placedAt: addDays(today, -5), deliveredAt: addDays(today, -2), items: [{ name: "Smart Watch", qty: 1, priceInr: 5999 }] }, tx);
      await this.add({ ...base, status: "processing", placedAt: addDays(today, -1), items: [{ name: "Yoga Mat", qty: 1, priceInr: 1299 }] }, tx);
    });
  }

  listForPhone(phone: string, q: Queryable = this.db): Promise<Order[]> {
    return this.select(q, "WHERE o.phone = $1", [phone]);
  }

  /** Same error for "missing" and "not yours" so order ids can't be probed. */
  async get(id: string, phone: string, q: Queryable = this.db): Promise<Order> {
    const [order] = await this.select(q, "WHERE o.id = $1 AND o.phone = $2", [id.toUpperCase(), phone]);
    if (!order) throw new DomainError(`No order ${id} found for this customer.`, 404);
    return order;
  }

  /** Only orders that have not shipped can be cancelled. */
  async cancel(id: string, phone: string, now = new Date(), q?: Queryable): Promise<Order> {
    return withTx(this.db, q, async (tx) => {
      const order = await this.get(id, phone, tx);
      if (order.status !== "processing") {
        throw new DomainError(
          order.status === "cancelled"
            ? `Order ${order.id} is already cancelled.`
            : `Order ${order.id} is ${order.status} and can no longer be cancelled. After delivery the return and refund process applies.`,
        );
      }
      await tx.query("UPDATE orders SET status = 'cancelled', cancelled_at = $2 WHERE id = $1 AND status = 'processing'", [order.id, localNow(now, this.tz).date]);
      return this.get(id, phone, tx);
    });
  }

  async refundEligibility(id: string, phone: string, now = new Date(), q: Queryable = this.db): Promise<{ eligible: boolean; reason: string }> {
    const order = await this.get(id, phone, q);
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
