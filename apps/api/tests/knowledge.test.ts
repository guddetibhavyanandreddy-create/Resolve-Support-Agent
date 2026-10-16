import { describe, expect, it } from "vitest";
import { KnowledgeBase } from "../src/services/knowledge.js";

describe("KnowledgeBase", () => {
  const kb = new KnowledgeBase();
  it("finds the refund article", () => expect(kb.search("how long does a refund take")[0].title).toBe("Refunds"));
  it("finds shipping info", () => expect(kb.search("when will my delivery arrive")[0].title).toBe("Shipping times"));
  it("returns nothing for unrelated text", () => expect(kb.search("zzzz qqqq")).toEqual([]));
});
