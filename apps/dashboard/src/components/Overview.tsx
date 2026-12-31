import type { KeyboardEvent } from "react";
import type { Api } from "../api";
import { formatDate, formatInr, maskPhone, percent } from "../format";
import type { Conversation } from "../types";
import { useLoad } from "../useLoad";
import { ServerRequestState } from "./ServerRequestState";

function Metric({ label, value, hint, className = "" }: { label: string; value: string | number; hint?: string; className?: string }) {
  return (
    <div className={`overview-metric ${className}`}>
      <span className="muted">{label}</span>
      <strong>{value}</strong>
      {hint && <small className="muted">{hint}</small>}
    </div>
  );
}

interface Props {
  api: Api;
  refreshKey: number;
  onViewAll: () => void;
  onOpenConversation: (id: string) => void;
}

export function Overview({ api, refreshKey, onViewAll, onOpenConversation }: Props) {
  const stats = useLoad((options) => api.stats(options), [api, refreshKey]);
  const conversations = useLoad((options) => api.conversations(options), [api, refreshKey]);
  const latestConversations = [...(conversations.data ?? [])]
    .sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""))
    .slice(0, 5);
  const botCount = conversations.data?.filter((conversation) => !conversation.humanTakeover).length ?? 0;
  const humanCount = conversations.data?.filter((conversation) => conversation.humanTakeover).length ?? 0;
  const totalCount = botCount + humanCount;

  function openConversationFromKey(event: KeyboardEvent<HTMLTableRowElement>, id: string) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpenConversation(id);
    }
  }

  return (
    <section className="overview">
      <ServerRequestState waking={stats.waking} retryExhausted={stats.retryExhausted} onRetry={stats.reload} />
      <ServerRequestState waking={conversations.waking} retryExhausted={conversations.retryExhausted} onRetry={conversations.reload} />
      {stats.data ? (
        <>
          <div className="overview-ticket-stats card" aria-label="Ticket numbers">
            <Metric label="Total tickets" value={stats.data.tickets.total} />
            <Metric label="Open" value={stats.data.tickets.byStatus.open ?? 0} />
            <Metric label="Needs a human" value={stats.data.tickets.byStatus.escalated ?? 0} className="needs-human" />
            <Metric label="Resolved" value={stats.data.tickets.byStatus.resolved ?? 0} className="resolved" />
          </div>
          <div className="overview-refund-stats card" aria-label="Refund and resolution numbers">
            <Metric label="Refunded" value={formatInr(stats.data.refunds.refundedInr)} />
            <Metric label="Auto-approved refunds" value={stats.data.refunds.autoApproved} hint="Handled by the agent" />
            <Metric label="Approved by your team" value={stats.data.refunds.manuallyApproved} />
            <Metric label="Resolved without a human" value={percent(stats.data.autoResolutionRate)} hint="Of all tickets" />
          </div>
        </>
      ) : (
        <div className={`overview-stats-state card${stats.error ? " error-state" : ""}`} role={stats.error ? "alert" : "status"}>
          {stats.loading && !stats.waking ? (
            <p>Loading ticket and refund numbers...</p>
          ) : stats.error && !stats.retryExhausted ? (
            <>
              <p>{stats.error.message}</p>
              <button onClick={stats.reload}>Retry</button>
            </>
          ) : null}
        </div>
      )}

      <div className="overview-lower-grid">
        <section className="card overview-latest-card" aria-labelledby="latest-conversations-title">
          <div className="overview-card-heading">
            <h2 id="latest-conversations-title">Latest conversations</h2>
            <button type="button" onClick={onViewAll}>View all</button>
          </div>
          {conversations.loading && !conversations.data && !conversations.waking && (
            <p className="overview-state" role="status">Loading conversations...</p>
          )}
          {conversations.error && !conversations.retryExhausted && (
            <div className="overview-state error-state" role="alert">
              <p>{conversations.error.message}</p>
              <button onClick={conversations.reload}>Retry</button>
            </div>
          )}
          {conversations.data && conversations.data.length === 0 && (
            <p className="overview-state" role="status">No conversations yet.</p>
          )}
          {conversations.data && conversations.data.length > 0 && (
            <div className="table-scroll overview-conversations-scroll">
              <table className="overview-conversations-table">
                <thead>
                  <tr>
                    <th>Conversation</th>
                    <th>Customer</th>
                    <th>Handled by</th>
                    <th>Last message</th>
                  </tr>
                </thead>
                <tbody>
                  {latestConversations.map((conversation: Conversation) => (
                    <tr
                      key={conversation.id}
                      tabIndex={0}
                      aria-label={`Open conversation ${conversation.id}`}
                      onClick={() => onOpenConversation(conversation.id)}
                      onKeyDown={(event) => openConversationFromKey(event, conversation.id)}
                    >
                      <td>{conversation.id}</td>
                      <td>{maskPhone(conversation.phone)}</td>
                      <td>
                        <span className={`badge ${conversation.humanTakeover ? "human" : "bot"}`}>
                          {conversation.humanTakeover ? "Human" : "Bot"}
                        </span>
                      </td>
                      <td>{conversation.lastMessageAt ? formatDate(conversation.lastMessageAt) : "No messages"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card overview-replying-card" aria-labelledby="who-is-replying-title">
          <h2 id="who-is-replying-title">Who is replying</h2>
          {conversations.loading && !conversations.data && !conversations.waking && (
            <p className="overview-state" role="status">Loading conversations...</p>
          )}
          {conversations.error && !conversations.retryExhausted && (
            <p className="overview-state error-state" role="alert">
              Could not load conversation counts. {conversations.error.message}
            </p>
          )}
          {conversations.data && (
            <>
              {totalCount === 0 && <p className="overview-state" role="status">No conversations yet.</p>}
              <div
                className={`replying-bar${totalCount === 0 ? " empty" : ""}`}
                role="img"
                aria-label={`${botCount} handled by bot, ${humanCount} handled by human`}
              >
                <span className="replying-bar-bot" style={{ flexGrow: botCount }} />
                <span className="replying-bar-human" style={{ flexGrow: humanCount }} />
              </div>
              <div className="replying-counts">
                <span><strong>{botCount}</strong> Bot</span>
                <span><strong>{humanCount}</strong> Human</span>
              </div>
            </>
          )}
        </section>
      </div>
    </section>
  );
}
