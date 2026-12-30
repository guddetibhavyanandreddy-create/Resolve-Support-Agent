import type { ActionResult, Conversation, ConversationMessage, Refund, RefundStatus, Stats, Ticket, TicketStatus } from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

interface Options {
  /** Empty in development (Vite proxies /admin). Set VITE_API_URL in production. */
  baseUrl?: string;
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
}

/** A small client for the admin API. Every call sends the admin key as a Bearer token. */
export function createApi(adminKey: string, options: Options = {}) {
  const baseUrl = options.baseUrl ?? import.meta.env.VITE_API_URL ?? "";
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await doFetch(`${baseUrl}/admin${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${adminKey}`, "Content-Type": "application/json" },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) options.onUnauthorized?.();
      throw new ApiError(body.error ?? res.statusText ?? "Request failed", res.status);
    }
    return body as T;
  }

  const post = <T>(path: string, data: unknown) => request<T>(path, { method: "POST", body: JSON.stringify(data) });
  const query = (status?: string) => (status ? `?status=${status}` : "");

  return {
    stats: () => request<Stats>("/stats"),
    tickets: (status?: TicketStatus) => request<Ticket[]>(`/tickets${query(status)}`),
    refunds: (status?: RefundStatus) => request<Refund[]>(`/refunds${query(status)}`),
    resolveTicket: (id: string, resolution: string) => post<{ ticket: Ticket } & ActionResult>(`/tickets/${id}/resolve`, { resolution }),
    approveRefund: (id: string, note?: string) => post<{ refund: Refund } & ActionResult>(`/refunds/${id}/approve`, { note }),
    rejectRefund: (id: string, reason: string) => post<{ refund: Refund } & ActionResult>(`/refunds/${id}/reject`, { reason }),
    conversations: () => request<Conversation[]>("/conversations"),
    conversationMessages: (id: string) => request<ConversationMessage[]>(`/conversations/${encodeURIComponent(id)}/messages`),
    setConversationTakeover: (id: string, active: boolean) =>
      request<{ active: boolean }>(`/conversations/${encodeURIComponent(id)}/takeover`, { method: "PATCH", body: JSON.stringify({ active }) }),
    sendConversationMessage: (id: string, text: string) =>
      post<{ messageId: number } & ActionResult>(`/conversations/${encodeURIComponent(id)}/messages`, { text }),
  };
}

export type Api = ReturnType<typeof createApi>;
