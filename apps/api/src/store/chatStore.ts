const MAX_PROCESSED_IDS = 5000;

/**
 * Webhook hygiene that lives outside the agent: dedupe and rate limiting.
 * (Conversation memory is handled by LangGraph's checkpointer.)
 */
export class ChatStore {
  private processed = new Set<string>();
  private hits = new Map<string, number[]>();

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
