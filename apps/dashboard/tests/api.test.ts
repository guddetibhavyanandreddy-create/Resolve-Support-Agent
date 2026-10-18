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
});
