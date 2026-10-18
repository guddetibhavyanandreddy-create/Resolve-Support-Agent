import { describe, expect, it } from "vitest";
import { formatInr, maskPhone, percent, titleCase } from "../src/format";

describe("format helpers", () => {
  it("masks all but the last 4 digits of a phone number", () => expect(maskPhone("919876543210")).toBe("••••3210"));
  it("formats rupees with Indian grouping", () => {
    expect(formatInr(2499)).toBe("₹2,499");
    expect(formatInr(125000)).toBe("₹1,25,000");
  });
  it("turns snake_case into readable text", () => expect(titleCase("pending_review")).toBe("Pending review"));
  it("rounds ratios to percentages", () => expect(percent(0.666)).toBe("67%"));
});
