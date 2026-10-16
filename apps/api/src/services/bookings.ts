export interface Service {
  id: string;
  name: string;
  durationMin: number;
  priceInr: number;
}

export interface Booking {
  id: string;
  phone: string;
  customerName: string;
  serviceId: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  status: "confirmed" | "cancelled";
}

export class BookingError extends Error {}

export const SERVICES: Service[] = [
  { id: "haircut", name: "Haircut", durationMin: 45, priceInr: 500 },
  { id: "coloring", name: "Hair coloring", durationMin: 90, priceInr: 2500 },
  { id: "facial", name: "Facial", durationMin: 60, priceInr: 1200 },
];

// Hourly slots, 10:00-17:00. Closed on Sundays.
export const SLOTS = ["10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00"];

export function localNow(now: Date, tz: string): { date: string; time: string } {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(now);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(now);
  return { date, time };
}

function assertValidDate(date: string): void {
  const d = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) {
    throw new BookingError(`Invalid date "${date}". Use YYYY-MM-DD.`);
  }
}

export class BookingRepo {
  private bookings: Booking[] = [];
  private seq = 1;

  constructor(private tz = "Asia/Kolkata") {}

  listServices(): Service[] {
    return SERVICES;
  }

  getAvailability(date: string, now = new Date()): string[] {
    assertValidDate(date);
    const today = localNow(now, this.tz);
    if (date < today.date) return [];
    if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) return [];
    const taken = new Set(
      this.bookings.filter((b) => b.date === date && b.status === "confirmed").map((b) => b.time),
    );
    return SLOTS.filter((s) => !taken.has(s) && !(date === today.date && s <= today.time));
  }

  create(
    input: { phone: string; customerName: string; serviceId: string; date: string; time: string },
    now = new Date(),
  ): Booking {
    if (!SERVICES.some((s) => s.id === input.serviceId)) {
      throw new BookingError(`Unknown service "${input.serviceId}".`);
    }
    const free = this.getAvailability(input.date, now);
    if (!free.includes(input.time)) {
      throw new BookingError(
        free.length
          ? `${input.time} on ${input.date} is not available. Free slots: ${free.join(", ")}.`
          : `No availability on ${input.date}.`,
      );
    }
    const booking: Booking = { id: `BK${String(this.seq++).padStart(4, "0")}`, ...input, status: "confirmed" };
    this.bookings.push(booking);
    return booking;
  }

  listForPhone(phone: string): Booking[] {
    return this.bookings.filter((b) => b.phone === phone && b.status === "confirmed");
  }

  cancel(id: string, phone: string): Booking {
    const b = this.bookings.find((x) => x.id === id && x.phone === phone && x.status === "confirmed");
    if (!b) throw new BookingError(`No active booking ${id} found for this customer.`);
    b.status = "cancelled";
    return b;
  }
}
