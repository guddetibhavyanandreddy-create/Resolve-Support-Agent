import { describe, expect, it, vi } from "vitest";
import { ApiError, createApi } from "../src/api";

const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

describe("admin API client", () => {
  it("sends the admin key as a Bearer token and parses the response", async () => {
    const fetchImpl = vi.fn(() => reply(200, [{ id: "TKT-0001" }]));
    const api = createApi("secret-key", { baseUrl: "http://api", fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(await api.tickets("escalated")).toEqual([{ id: "TKT-0001" }]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://api/admin/tickets?status=escalated");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret-key");
  });

  it("posts JSON bodies for actions", async () => {
    const fetchImpl = vi.fn(() => reply(200, { notified: true }));
    const api = createApi("k", { baseUrl: "", fetchImpl: fetchImpl as unknown as typeof fetch });
    await api.rejectRefund("RFD-0001", "Not covered");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/admin/refunds/RFD-0001/reject");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ reason: "Not covered" });
  });

  it("throws ApiError with the server's message, and signals unauthorized", async () => {
    const onUnauthorized = vi.fn();
    const fetchImpl = vi.fn(() => reply(401, { error: "Unauthorized" }));
    const api = createApi("bad", { baseUrl: "", onUnauthorized, fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(api.stats()).rejects.toMatchObject({ status: 401, message: "Unauthorized" });
    await expect(api.stats()).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalled();
  });

  it("retries a GET network failure and 503 every five seconds", async () => {
    vi.useFakeTimers();
    try {
      let attempt = 0;
      const fetchImpl = vi.fn(() => {
        attempt += 1;
        if (attempt === 1) return Promise.reject(new TypeError("Network error"));
        if (attempt === 2) return reply(503, { error: "Starting" });
        return reply(200, {});
      });
      const onRetry = vi.fn();
      const api = createApi("k", { fetchImpl: fetchImpl as unknown as typeof fetch });
      const result = api.stats({ onRetry });

      expect(fetchImpl).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(result).resolves.toEqual({});
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      expect(onRetry).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops GET retries after 90 seconds and reports the connection message", async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn(() => reply(503, { error: "Unavailable" }));
      const api = createApi("k", { fetchImpl: fetchImpl as unknown as typeof fetch });
      const result = api.stats();
      const failure = expect(result).rejects.toMatchObject({
        message: "We couldn't reach the server. Check your connection and try again.",
        status: 503,
      });

      await vi.advanceTimersByTimeAsync(90_000);
      await failure;
      expect(fetchImpl).toHaveBeenCalledTimes(19);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not retry POST, PATCH, 401, or 429 requests", async () => {
    const fetchImpl = vi.fn()
      .mockImplementationOnce(() => reply(502, { error: "Failed" }))
      .mockImplementationOnce(() => reply(503, { error: "Failed" }))
      .mockImplementationOnce(() => reply(401, { error: "Unauthorized" }))
      .mockImplementationOnce(() => reply(429, { error: "Too many requests" }));
    const api = createApi("k", { fetchImpl: fetchImpl as unknown as typeof fetch });

    await expect(api.rejectRefund("RFD-0001", "Reason")).rejects.toMatchObject({ status: 502 });
    await expect(api.setConversationTakeover("CONV-0001", true)).rejects.toMatchObject({ status: 503 });
    await expect(api.stats()).rejects.toMatchObject({ status: 401 });
    await expect(api.stats()).rejects.toMatchObject({ status: 429 });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("cancels the retry delay when its signal is aborted", async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn(() => reply(503, { error: "Starting" }));
      const api = createApi("k", { fetchImpl: fetchImpl as unknown as typeof fetch });
      const controller = new AbortController();
      const result = api.stats({ signal: controller.signal });
      const failure = expect(result).rejects.toBeDefined();
      controller.abort();

      await failure;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
