import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";

const KEY = "test-admin-key-1234567";
const ticket = {
  id: "TKT-0001", phone: "919876543210", category: "refund", priority: "normal", subject: "Refund for ORD-1004",
  description: "Screen is cracked", orderId: "ORD-1004", status: "escalated", escalationReason: "Refund needs human approval",
  createdAt: "2026-10-16T05:00:00.000Z",
  events: [{ at: "2026-10-16T05:00:00.000Z", actor: "agent", note: "Ticket created" }, { at: "2026-10-16T05:00:01.000Z", actor: "system", note: "Escalated: Refund needs human approval" }],
};
const refund = { id: "RFD-0001", phone: "919876543210", orderId: "ORD-1004", ticketId: "TKT-0001", amountInr: 5999, reason: "Screen is cracked", status: "pending_review", createdAt: "2026-10-16T05:00:00.000Z" };
const stats = {
  tickets: { total: 3, byStatus: { escalated: 1, resolved: 2 }, byCategory: { refund: 3 } },
  refunds: { byStatus: { approved: 1, pending_review: 1 }, refundedInr: 2499, autoApproved: 1, manuallyApproved: 0 },
  autoResolutionRate: 0.67,
};

let fetchMock: ReturnType<typeof vi.fn>;
let takeoverActive: boolean;
let failHumanSend: boolean;
let failConversationList: boolean;
let conversationList: Array<{
  id: string;
  phone: string;
  lastMessageAt: string;
  humanTakeover: boolean;
  createdAt: string;
  updatedAt: string;
}>;
let conversationMessages: Array<Record<string, unknown>>;
const json = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

beforeEach(() => {
  sessionStorage.clear();
  takeoverActive = false;
  failHumanSend = false;
  failConversationList = false;
  conversationList = [{
    id: "CONV-0001", phone: "919876543210", lastMessageAt: "2026-10-16T05:00:00.000Z",
    humanTakeover: false, createdAt: "2026-10-16T05:00:00.000Z", updatedAt: "2026-10-16T05:00:00.000Z",
  }];
  conversationMessages = [{
    id: 1, conversationId: "CONV-0001", sender: "bot", text: "Could not deliver this reply",
    status: "failed", attemptCount: 0, createdAt: "2026-10-16T05:00:00.000Z",
    updatedAt: "2026-10-16T05:00:00.000Z",
  }];
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const auth = (init?.headers as Record<string, string>)?.Authorization;
    if (auth !== `Bearer ${KEY}`) return json(401, { error: "Unauthorized" });
    if (url.endsWith("/admin/stats")) return json(200, stats);
    if (url.endsWith("/admin/conversations/CONV-0001/takeover") && init?.method === "PATCH") {
      takeoverActive = (JSON.parse(init.body as string) as { active: boolean }).active;
      return json(200, { active: takeoverActive });
    }
    if (url.endsWith("/admin/conversations/CONV-0001/messages") && init?.method === "POST") {
      const { text } = JSON.parse(init.body as string) as { text: string };
      conversationMessages.push({
        id: conversationMessages.length + 1, conversationId: "CONV-0001", sender: "human", text,
        status: failHumanSend ? "failed" : "sent", attemptCount: 0,
        createdAt: "2026-10-16T05:01:00.000Z", updatedAt: "2026-10-16T05:01:00.000Z",
      });
      return failHumanSend ? json(502, { error: "Human reply could not be delivered", notified: false }) : json(201, { notified: true, messageId: 2 });
    }
    if (url.endsWith("/admin/conversations/CONV-0001/messages")) {
      return json(200, conversationMessages);
    }
    if (url.endsWith("/admin/conversations")) {
      if (failConversationList) return json(500, { error: "Conversation list unavailable" });
      return json(200, conversationList.map((conversation) =>
        conversation.id === "CONV-0001" ? { ...conversation, humanTakeover: takeoverActive } : conversation,
      ));
    }
    if (url.includes("/admin/tickets/") && url.endsWith("/resolve")) return json(200, { ticket: { ...ticket, status: "resolved" }, notified: true });
    if (url.includes("/admin/tickets")) return json(200, [ticket]);
    if (url.endsWith("/approve")) return json(200, { refund: { ...refund, status: "approved" }, notified: false });
    if (url.includes("/admin/refunds")) return json(200, [refund]);
    return json(404, { error: "not found" });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function signIn(key = KEY) {
  const user = userEvent.setup();
  render(<App />);
  await user.type(screen.getByLabelText("Admin key"), key);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  return user;
}

describe("support console", () => {
  it("rejects a wrong admin key", async () => {
    await signIn("wrong-key-12345");
    expect((await screen.findByRole("alert")).textContent).toContain("not accepted");
  });

  it("signs in and shows the overview numbers", async () => {
    await signIn();
    expect(await screen.findByText("Total tickets")).toBeTruthy();
    expect(screen.getByText("₹2,499")).toBeTruthy();
    expect(screen.getByText("67%")).toBeTruthy();
  });

  it("shows the five latest conversations and opens the selected chat", async () => {
    conversationList = Array.from({ length: 6 }, (_, index) => {
      const timestamp = new Date(Date.UTC(2026, 9, 20 - index, 5)).toISOString();
      return {
        id: `CONV-000${index + 1}`,
        phone: `91987654321${index}`,
        lastMessageAt: timestamp,
        humanTakeover: index % 2 === 1,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
    });
    const user = await signIn();

    expect(await screen.findByRole("img", { name: "3 handled by bot, 3 handled by human" })).toBeTruthy();
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(6);
    expect(screen.queryByText("CONV-0006")).toBeNull();
    await user.click(screen.getByRole("row", { name: "Open conversation CONV-0001" }));
    expect(await screen.findByRole("heading", { name: "••••3210" })).toBeTruthy();
    expect(await screen.findByText("CONV-0001 on WhatsApp")).toBeTruthy();
  });

  it("keeps ticket numbers visible when the overview conversation request fails", async () => {
    failConversationList = true;
    await signIn();

    expect(await screen.findByText("Total tickets")).toBeTruthy();
    expect(await screen.findByText("Conversation list unavailable")).toBeTruthy();
    expect(screen.getByText("Could not load conversation counts. Conversation list unavailable")).toBeTruthy();
  });

  it("opens all conversations from the overview", async () => {
    const user = await signIn();
    await user.click(await screen.findByRole("button", { name: "View all" }));

    expect(await screen.findByRole("region", { name: "Conversations and chat" })).toBeTruthy();
  });

  it("shows a ticket's timeline with the phone number masked", async () => {
    const user = await signIn();
    await user.click(await screen.findByRole("button", { name: "Tickets" }));
    await user.click(await screen.findByText("TKT-0001"));
    expect(await screen.findByText("Ticket created")).toBeTruthy();
    expect(screen.getAllByText(/••••3210/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/919876543210/)).toBeNull();
  });

  it("shows a failed outbound conversation message as failed", async () => {
    const user = await signIn();
    await user.click(await screen.findByRole("button", { name: "Conversations" }));
    await user.click(await screen.findByText("CONV-0001"));

    expect(await screen.findByText("Could not deliver this reply")).toBeTruthy();
    expect(await screen.findByText("Not delivered")).toBeTruthy();
  });

  it("filters the loaded conversation list and returns to the list from chat", async () => {
    const user = await signIn();
    await user.click(await screen.findByRole("button", { name: "Conversations" }));
    await user.click(screen.getByRole("button", { name: "Human", exact: true }));
    expect(await screen.findByText("No human-handling conversations.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Bot", exact: true }));
    expect(await screen.findByText("CONV-0001")).toBeTruthy();
    await user.click(screen.getByText("CONV-0001"));
    await user.click(screen.getByRole("button", { name: "Back to conversations" }));
    expect(await screen.findByText("CONV-0001")).toBeTruthy();
  });

  it("toggles takeover and shows the human-handling badge in the list", async () => {
    const user = await signIn();
    await user.click(await screen.findByRole("button", { name: "Conversations" }));
    await user.click(await screen.findByText("CONV-0001"));

    await user.click(await screen.findByRole("button", { name: "Take over" }));
    expect(await screen.findByRole("button", { name: "Hand back to bot" })).toBeTruthy();
    expect((await screen.findAllByText("Human handling")).length).toBeGreaterThanOrEqual(1);

    const takeoverCall = fetchMock.mock.calls.find(([url, init]) =>
      String(url).endsWith("/takeover") && (init as RequestInit).method === "PATCH",
    );
    expect(takeoverCall).toBeDefined();
    expect(JSON.parse((takeoverCall![1] as RequestInit).body as string)).toEqual({ active: true });

    await user.click(screen.getByRole("button", { name: "Hand back to bot" }));
    expect(await screen.findByRole("button", { name: "Take over" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Human handling")).toBeNull());
    const takeoverCalls = fetchMock.mock.calls.filter(([url, init]) =>
      String(url).endsWith("/takeover") && (init as RequestInit).method === "PATCH",
    );
    expect(JSON.parse((takeoverCalls[1][1] as RequestInit).body as string)).toEqual({ active: false });
  });

  it("sends a human reply and refreshes the chat", async () => {
    const user = await signIn();
    await user.click(await screen.findByRole("button", { name: "Conversations" }));
    await user.click(await screen.findByText("CONV-0001"));
    await user.click(await screen.findByRole("button", { name: "Take over" }));
    await user.type(await screen.findByLabelText("Reply as human"), "I can help with that.");
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("I can help with that.")).toBeTruthy();
    expect(screen.getAllByText(/^Human,/).length).toBeGreaterThan(0);
    const sendCall = fetchMock.mock.calls.find(([url, init]) =>
      String(url).endsWith("/admin/conversations/CONV-0001/messages") && (init as RequestInit).method === "POST",
    );
    expect(sendCall).toBeDefined();
    expect(JSON.parse((sendCall![1] as RequestInit).body as string)).toEqual({ text: "I can help with that." });
  });

  it("shows a failed status when sending a human reply fails", async () => {
    failHumanSend = true;
    const user = await signIn();
    await user.click(await screen.findByRole("button", { name: "Conversations" }));
    await user.click(await screen.findByText("CONV-0001"));
    await user.click(await screen.findByRole("button", { name: "Take over" }));
    await user.type(await screen.findByLabelText("Reply as human"), "Please check this.");
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Please check this.")).toBeTruthy();
    expect(await screen.findAllByText("Not delivered")).toHaveLength(2);
  });

  it("approves a pending refund and warns when WhatsApp could not be notified", async () => {
    const user = await signIn();
    await user.click(await screen.findByRole("button", { name: "Refunds" }));
    expect(await screen.findByText("₹5,999")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Refund RFD-0001 approved"));
    expect(screen.getByRole("status").textContent).toContain("could not be sent");
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/approve"))!;
    expect((call[1] as RequestInit).method).toBe("POST");
  });

  it("requires a reason before rejecting", async () => {
    const user = await signIn();
    await user.click(await screen.findByRole("button", { name: "Refunds" }));
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    expect((screen.getByRole("button", { name: "Confirm reject" }) as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByLabelText("Rejection reason"), "Damage not covered");
    expect((screen.getByRole("button", { name: "Confirm reject" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
