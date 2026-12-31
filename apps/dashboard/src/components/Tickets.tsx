import { useState } from "react";
import type { Api } from "../api";
import { formatDate, maskPhone, titleCase } from "../format";
import type { ActionResult, Ticket, TicketStatus } from "../types";
import { useLoad } from "../useLoad";
import { ServerRequestState } from "./ServerRequestState";

interface Props {
  api: Api;
  refreshKey: number;
  onResult: (r: ActionResult, doneText: string) => void;
  onError: (err: unknown) => void;
}

function Detail({ ticket, api, onResult, onError, onDone }: { ticket: Ticket } & Omit<Props, "refreshKey"> & { onDone: () => void }) {
  const [resolution, setResolution] = useState("");
  const [busy, setBusy] = useState(false);

  async function resolve() {
    setBusy(true);
    try {
      const result = await api.resolveTicket(ticket.id, resolution.trim());
      onResult(result, `Ticket ${ticket.id} resolved.`);
      setResolution("");
      onDone();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="card detail">
      <h2>{ticket.id}: {ticket.subject}</h2>
      <p className="muted">
        {titleCase(ticket.category)} · <span className={`badge ${ticket.priority}`}>{titleCase(ticket.priority)} priority</span> · {maskPhone(ticket.phone)}
        {ticket.orderId && <> · {ticket.orderId}</>}
      </p>
      <p>{ticket.description}</p>
      {ticket.escalationReason && <p className="notice warn">Escalated: {ticket.escalationReason}</p>}
      {ticket.resolution && <p className="notice ok">Resolution: {ticket.resolution}</p>}

      <h3>Timeline</h3>
      <ol className="timeline">
        {ticket.events.map((e, i) => (
          <li key={i}>
            <span className={`actor ${e.actor}`}>{e.actor}</span> {e.note}
            <small className="muted"> {formatDate(e.at)}</small>
          </li>
        ))}
      </ol>

      {ticket.status !== "resolved" && (
        <div className="stack">
          <label htmlFor="resolution">Resolution message (sent to the customer on WhatsApp)</label>
          <textarea id="resolution" rows={3} value={resolution} onChange={(e) => setResolution(e.target.value)} />
          <button className="primary" disabled={busy || resolution.trim().length < 3} onClick={resolve}>
            {busy ? "Saving..." : "Resolve and notify"}
          </button>
        </div>
      )}
    </aside>
  );
}

export function Tickets({ api, refreshKey, onResult, onError }: Props) {
  const [status, setStatus] = useState<TicketStatus | "">("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { data, error, loading, waking, retryExhausted, reload } = useLoad(
    (options) => api.tickets(status || undefined, options),
    [api, status, refreshKey],
  );
  const selected = data?.find((t) => t.id === selectedId);

  return (
    <section className="split">
      <div>
        <ServerRequestState waking={waking} retryExhausted={retryExhausted} onRetry={reload} />
        <div className="toolbar">
          <label htmlFor="status">Status</label>
          <select id="status" value={status} onChange={(e) => setStatus(e.target.value as TicketStatus | "")}>
            <option value="">All</option>
            <option value="open">Open</option>
            <option value="escalated">Escalated</option>
            <option value="resolved">Resolved</option>
          </select>
        </div>
        {loading && !data && !waking && <p className="page-state" role="status">Loading tickets...</p>}
        {error && !retryExhausted && (
          <div className="page-state error-state" role="alert">
            <p>{error.message}</p>
            <button onClick={reload}>Retry</button>
          </div>
        )}
        {data && data.length === 0 && <p className="page-state" role="status">No tickets yet. Chat with the agent and they will appear here.</p>}
        {data && data.length > 0 && (
          <div className="table-scroll">
            <table className="tickets-table">
              <thead>
                <tr><th>Ticket</th><th>Customer</th><th>Category</th><th>Status</th><th className="date-cell">Created</th></tr>
              </thead>
              <tbody>
                {[...data].reverse().map((t) => (
                  <tr key={t.id} className={t.id === selectedId ? "selected" : ""} onClick={() => setSelectedId(t.id)}>
                    <td>{t.id}</td>
                    <td>{maskPhone(t.phone)}</td>
                    <td>{titleCase(t.category)}</td>
                    <td><span className={`badge ${t.status}`}>{titleCase(t.status)}</span></td>
                    <td className="date-cell">{formatDate(t.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {selected && <Detail ticket={selected} api={api} onResult={onResult} onError={onError} onDone={reload} />}
    </section>
  );
}
