export interface Article {
  id: string;
  title: string;
  keywords: string[];
  content: string;
}

export const ARTICLES: Article[] = [
  { id: "shipping", title: "Shipping times", keywords: ["shipping", "delivery", "dispatch", "when", "arrive"],
    content: "Orders are dispatched within 1 business day. Standard delivery takes 3-5 business days; express takes 1-2. Tracking is shared once the order ships." },
  { id: "returns", title: "Return policy", keywords: ["return", "exchange", "replace", "send back"],
    content: "Items can be returned within 7 days of delivery if unused and in original packaging. Damaged or wrong items are replaced free of charge." },
  { id: "refunds", title: "Refunds", keywords: ["refund", "money", "back", "reimbursement"],
    content: "Refund requests are reviewed by the support team within 24 hours. Approved refunds reach the original payment method in 5-7 business days." },
  { id: "cancel", title: "Order cancellation", keywords: ["cancel", "cancellation", "stop order"],
    content: "Orders can be cancelled before they ship. Once shipped, wait for delivery and use the return process instead." },
  { id: "warranty", title: "Warranty", keywords: ["warranty", "defect", "repair", "broken", "faulty"],
    content: "Electronics carry a 12-month manufacturer warranty covering defects. Accidental damage is not covered." },
  { id: "payments", title: "Payment methods", keywords: ["payment", "pay", "card", "upi", "cod", "failed"],
    content: "We accept UPI, cards, net banking and cash on delivery. If a payment failed but money was debited, it is auto-reversed within 5-7 business days." },
  { id: "hours", title: "Support hours", keywords: ["hours", "contact", "human", "agent", "call", "support"],
    content: "Human support is available Mon-Sat, 9:00-19:00 IST. Tickets raised outside these hours are picked up the next working day." },
];

const STOPWORDS = new Set(["the", "and", "for", "you", "your", "can", "how", "what", "was", "are", "with", "this", "that", "have", "not", "get", "did", "does", "from", "about", "need", "want"]);

function tokenize(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

export class KnowledgeBase {
  constructor(private articles: Article[] = ARTICLES) {}

  /** Keyword-overlap search. Swap for embeddings/vector search when the KB grows. */
  search(query: string, limit = 3): { title: string; content: string }[] {
    const tokens = tokenize(query);
    return this.articles
      .map((a) => {
        const title = a.title.toLowerCase();
        const keywords = a.keywords.join(" ");
        const body = a.content.toLowerCase();
        const score = tokens.reduce(
          (s, t) => s + (title.includes(t) ? 3 : 0) + (keywords.includes(t) ? 2 : 0) + (body.includes(t) ? 1 : 0),
          0,
        );
        return { a, score };
      })
      .filter((x) => x.score > 0)
      .sort((x, y) => y.score - x.score)
      .slice(0, limit)
      .map(({ a }) => ({ title: a.title, content: a.content }));
  }
}
