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

export interface ApiRequestOptions {
  signal?: AbortSignal;
  onRetry?: () => void;
}

const RETRY_INTERVAL_MS = 5_000;
const RETRY_WINDOW_MS = 90_000;
const RETRYABLE_STATUSES = new Set([502, 503, 504]);

function isRetryable(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof ApiError && RETRYABLE_STATUSES.has(error.status));
}

function waitForRetry(delay: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }

    const cleanup = () => signal?.removeEventListener("abort", abort);
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, delay);
    const abort = () => {
      clearTimeout(timer);
      cleanup();
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
}

const UNREACHABLE_MESSAGE = "We couldn't reach the server. Check your connection and try again.";

/** A small client for the admin API. Every call sends the admin key as a Bearer token. */
export function createApi(adminKey: string, options: Options = {}) {
  const baseUrl = options.baseUrl ?? import.meta.env.VITE_API_URL ?? "";
  const doFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

  async function request<T>(path: string, init: RequestInit = {}, requestOptions: ApiRequestOptions = {}): Promise<T> {
    const method = (init.method ?? "GET").toUpperCase();
    const startedAt = Date.now();
    let retried = false;
    let res: Response;

    while (true) {
      try {
        res = await doFetch(`${baseUrl}/admin${path}`, {
          ...init,
          signal: requestOptions.signal ?? init.signal,
          headers: { Authorization: `Bearer ${adminKey}`, "Content-Type": "application/json" },
        });
      } catch (error) {
        if (requestOptions.signal?.aborted || method !== "GET" || !isRetryable(error)) throw error;
        const remaining = RETRY_WINDOW_MS - (Date.now() - startedAt);
        if (remaining <= 0) {
          if (retried) throw new ApiError(UNREACHABLE_MESSAGE, 0);
          throw error;
        }
        retried = true;
        requestOptions.onRetry?.();
        await waitForRetry(Math.min(RETRY_INTERVAL_MS, remaining), requestOptions.signal);
        continue;
      }

      if (
        method === "GET" &&
        !res.ok &&
        RETRYABLE_STATUSES.has(res.status)
      ) {
        const remaining = RETRY_WINDOW_MS - (Date.now() - startedAt);
        if (remaining > 0) {
          retried = true;
          requestOptions.onRetry?.();
          await waitForRetry(Math.min(RETRY_INTERVAL_MS, remaining), requestOptions.signal);
          continue;
        }
      }
      break;
    }

    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) options.onUnauthorized?.();
      const error = new ApiError(body.error ?? res.statusText ?? "Request failed", res.status);
      if (retried && method === "GET" && res.status !== 401 && res.status !== 429) {
        throw new ApiError(UNREACHABLE_MESSAGE, res.status);
      }
      throw error;
    }
    return body as T;
  }

  const post = <T>(path: string, data: unknown) => request<T>(path, { method: "POST", body: JSON.stringify(data) });
  const query = (status?: string) => (status ? `?status=${status}` : "");

  return {
    stats: (requestOptions?: ApiRequestOptions) => request<Stats>("/stats", {}, requestOptions),
    tickets: (status?: TicketStatus, requestOptions?: ApiRequestOptions) => request<Ticket[]>(`/tickets${query(status)}`, {}, requestOptions),
    refunds: (status?: RefundStatus, requestOptions?: ApiRequestOptions) => request<Refund[]>(`/refunds${query(status)}`, {}, requestOptions),
    resolveTicket: (id: string, resolution: string) => post<{ ticket: Ticket } & ActionResult>(`/tickets/${id}/resolve`, { resolution }),
    approveRefund: (id: string, note?: string) => post<{ refund: Refund } & ActionResult>(`/refunds/${id}/approve`, { note }),
    rejectRefund: (id: string, reason: string) => post<{ refund: Refund } & ActionResult>(`/refunds/${id}/reject`, { reason }),
    conversations: (requestOptions?: ApiRequestOptions) => request<Conversation[]>("/conversations", {}, requestOptions),
    conversationMessages: (id: string, requestOptions?: ApiRequestOptions) =>
      request<ConversationMessage[]>(`/conversations/${encodeURIComponent(id)}/messages`, {}, requestOptions),
    setConversationTakeover: (id: string, active: boolean) =>
      request<{ active: boolean }>(`/conversations/${encodeURIComponent(id)}/takeover`, { method: "PATCH", body: JSON.stringify({ active }) }),
    sendConversationMessage: (id: string, text: string) =>
      post<{ messageId: number } & ActionResult>(`/conversations/${encodeURIComponent(id)}/messages`, { text }),
  };
}

export type Api = ReturnType<typeof createApi>;
