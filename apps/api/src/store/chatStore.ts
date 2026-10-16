import type Anthropic from "@anthropic-ai/sdk";

type Msg = Anthropic.MessageParam;

const MAX_MESSAGES = 30;
const MAX_PROCESSED_IDS = 5000;

/** In-memory store. Swap for Postgres/Redis behind the same methods (Phase 2). */
export class ChatStore {
  private histories = new Map<string, Msg[]>();
  private processed = new Set<string>();
  private hits = new Map<string, number[]>();

  getHistory(userId: string): Msg[] {
    return this.histories.get(userId) ?? [];
  }

  saveHistory(userId: string, history: Msg[]): void {
    this.histories.set(userId, trim(history));
  }

  /** Returns true the first time an id is seen (WhatsApp retries webhooks). */
  markProcessed(messageId: string): boolean {
    if (this.processed.has(messageId)) return false;
    this.processed.add(messageId);
    if (this.processed.size > MAX_PROCESSED_IDS) {
      const oldest = this.processed.values().next().value;
      if (oldest) this.processed.delete(oldest);
    }
    return true;
  }

  /** Simple sliding-window rate limit per user. */
  allow(userId: string, limit = 20, windowMs = 60 * 60 * 1000, now = Date.now()): boolean {
    const recent = (this.hits.get(userId) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) {
      this.hits.set(userId, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(userId, recent);
    return true;
  }
}

/** Keep the tail, but always start on a plain user message so tool_use/tool_result pairs stay intact. */
export function trim(history: Msg[]): Msg[] {
  const tail = history.slice(-MAX_MESSAGES);
  while (tail.length && !(tail[0].role === "user" && typeof tail[0].content === "string")) tail.shift();
  return tail;
}
