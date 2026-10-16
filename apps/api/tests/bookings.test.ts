import { describe, expect, it } from "vitest";
import { BookingError, BookingRepo } from "../src/services/bookings.js";

// Friday 16 Oct 2026, 10:30 IST
const NOW = new Date("2026-10-16T05:00:00Z");
const base = { phone: "911", customerName: "Asha", serviceId: "haircut" };

describe("BookingRepo", () => {
  it("books a free slot and then hides it", () => {
    const repo = new BookingRepo("Asia/Kolkata");
    repo.create({ ...base, date: "2026-10-17", time: "11:00" }, NOW);
    expect(repo.getAvailability("2026-10-17", NOW)).not.toContain("11:00");
  });

  it("rejects double booking", () => {
    const repo = new BookingRepo("Asia/Kolkata");
    repo.create({ ...base, date: "2026-10-17", time: "11:00" }, NOW);
    expect(() => repo.create({ ...base, phone: "922", date: "2026-10-17", time: "11:00" }, NOW)).toThrow(BookingError);
  });

  it("rejects Sundays, past dates and past slots today", () => {
    const repo = new BookingRepo("Asia/Kolkata");
    expect(repo.getAvailability("2026-10-18", NOW)).toEqual([]);
    expect(repo.getAvailability("2026-10-15", NOW)).toEqual([]);
    expect(repo.getAvailability("2026-10-16", NOW)).not.toContain("10:00");
    expect(repo.getAvailability("2026-10-16", NOW)).toContain("11:00");
  });

  it("rejects invalid dates and unknown services", () => {
    const repo = new BookingRepo("Asia/Kolkata");
    expect(() => repo.getAvailability("2026-02-31")).toThrow(BookingError);
    expect(() => repo.create({ ...base, serviceId: "nope", date: "2026-10-17", time: "11:00" }, NOW)).toThrow(BookingError);
  });

  it("only lets customers cancel their own bookings", () => {
    const repo = new BookingRepo("Asia/Kolkata");
    const b = repo.create({ ...base, date: "2026-10-17", time: "12:00" }, NOW);
    expect(() => repo.cancel(b.id, "someone-else")).toThrow(BookingError);
    expect(repo.cancel(b.id, "911").status).toBe("cancelled");
  });
});
