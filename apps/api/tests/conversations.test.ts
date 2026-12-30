import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/client.js";
import { ConversationRepo } from "../src/services/conversations.js";
import { createTestDb, resetDb } from "./helpers/testDb.js";

const NOW = new Date("2026-10-16T05:00:00Z");

let db: Db;
let conversations: ConversationRepo;

beforeAll(async () => {
  db = await createTestDb();
  conversations = new ConversationRepo(db);
});

beforeEach(async () => {
  await resetDb(db);
});

afterAll(() => db.close());

describe("persistent conversations", () => {
  it("saves inbound and outbound messages and allows failed outbound messages to be shown", async () => {
    const inbound = await conversations.claimInbound("911", "wamid.IN", "refund please", NOW);
    expect(inbound.claimed).toBe(true);
    await conversations.markInbound(inbound.messageId!, "processed", NOW);
    await conversations.saveOutbound(inbound.conversationId, "bot", "Pending reply", undefined, "pending", NOW);
    await conversations.saveOutbound(inbound.conversationId, "human", "Human follow-up", "wamid.HUMAN", "sent", NOW);
    const failed = await conversations.saveOutbound(inbound.conversationId, "bot", "Delivery failed", "wamid.BAD", "failed", NOW);

    const messages = await conversations.messages(inbound.conversationId);
    expect(messages.map((m) => m.sender)).toEqual(["customer", "bot", "human", "bot"]);
    expect(messages[0].status).toBe("processed");
    expect(messages[3]).toEqual(expect.objectContaining({ id: failed.id, status: "failed", text: "Delivery failed" }));
  });

  it("reads and changes takeover state and saves human replies with delivery statuses", async () => {
    const inbound = await conversations.claimInbound("914", "wamid.TAKEOVER", "need a person", NOW);
    expect(await conversations.getHumanTakeover(inbound.conversationId)).toBe(false);
    expect(await conversations.setHumanTakeover(inbound.conversationId, true, NOW)).toBe(true);
    expect(await conversations.getHumanTakeover(inbound.conversationId)).toBe(true);

    const sent = await conversations.saveHumanMessage(inbound.conversationId, "I can help.", "pending", NOW);
    await conversations.updateOutboundStatus(sent.id, "sent", "wamid.HUMAN-SENT", NOW);
    const failed = await conversations.saveHumanMessage(inbound.conversationId, "Another reply", "pending", NOW);
    await conversations.updateOutboundStatus(failed.id, "failed", undefined, NOW);

    const messages = await conversations.messages(inbound.conversationId);
    expect(messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: sent.id, sender: "human", text: "I can help.", status: "sent", waMessageId: "wamid.HUMAN-SENT" }),
      expect.objectContaining({ id: failed.id, sender: "human", text: "Another reply", status: "failed" }),
    ]));
    expect(await conversations.setHumanTakeover(inbound.conversationId, false, NOW)).toBe(true);
    expect(await conversations.getHumanTakeover(inbound.conversationId)).toBe(false);
    expect(await conversations.setHumanTakeover("CONV-MISSING", true, NOW)).toBe(false);
    expect(await conversations.getHumanTakeover("CONV-MISSING")).toBeUndefined();
  });

  it("atomically dedupes an inbound id and resumes timed-out processing", async () => {
    const first = await conversations.claimInbound("912", "wamid.SAME", "help", NOW, 1000);
    expect(first.claimed).toBe(true);

    const duplicate = await conversations.claimInbound("912", "wamid.SAME", "help", NOW, 1000);
    expect(duplicate.claimed).toBe(false);

    const processed = await conversations.markInbound(first.messageId!, "processed", NOW);
    void processed;
    const repeatedProcessed = await conversations.claimInbound("912", "wamid.SAME", "help", NOW, 1000);
    expect(repeatedProcessed.claimed).toBe(false);

    const crashing = await conversations.claimInbound("913", "wamid.CRASH", "crash", NOW, 1000);
    expect(crashing.claimed).toBe(true);
    const retry = await conversations.claimInbound(
      "913",
      "wamid.CRASH",
      "crash",
      new Date(NOW.getTime() + 5000),
      1000,
    );
    expect(retry.claimed).toBe(true);
  });

  it("refuses to reset a database outside the dedicated test helper", async () => {
    const outside = {
      query: async () => ({ rows: [] }),
      exec: async () => undefined,
      transaction: async () => undefined,
      close: async () => undefined,
    } as Db;

    await expect(resetDb(outside)).rejects.toThrow("Refusing to reset");
  });
});
