import { useState } from "react";
import type { Api } from "../api";
import { formatDate, formatInr, maskPhone, titleCase } from "../format";
import type { ActionResult, Refund } from "../types";
import { useLoad } from "../useLoad";
import { ServerRequestState } from "./ServerRequestState";

interface Props {
  api: Api;
  refreshKey: number;
  onResult: (r: ActionResult, doneText: string) => void;
  onError: (err: unknown) => void;
}

const ORDER = { pending_review: 0, approved: 1, rejected: 2 } as const;

export function Refunds({ api, refreshKey, onResult, onError }: Props) {
  const { data, error, loading, waking, retryExhausted, reload } = useLoad(
    (options) => api.refunds(undefined, options),
    [api, refreshKey],
  );
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  async function act(refund: Refund, run: () => Promise<ActionResult>, doneText: string) {
    setBusyId(refund.id);
    try {
      onResult(await run(), doneText);
      setRejecting(null);
      setReason("");
      reload();
    } catch (err) {
      onError(err);
    } finally {
      setBusyId(null);
    }
  }

  if (waking || retryExhausted) {
    return <ServerRequestState waking={waking} retryExhausted={retryExhausted} onRetry={reload} />;
  }
  if (loading && !data) return <p className="page-state" role="status">Loading refunds...</p>;
  if (error) {
    return (
      <div className="page-state card error-state" role="alert">
        <p>{error.message}</p>
        <button onClick={reload}>Retry</button>
      </div>
    );
  }
  if (!data || data.length === 0) return <p className="page-state" role="status">No refunds yet.</p>;

  const sorted = [...data].sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="table-scroll">
      <table className="refunds-table">
        <thead>
          <tr><th>Refund</th><th>Order</th><th>Customer</th><th className="numeric-cell">Amount</th><th>Reason</th><th>Status</th><th /></tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.id}>
              <td>{r.id}<br /><small className="muted table-date">{formatDate(r.createdAt)}</small></td>
              <td>{r.orderId}</td>
              <td>{maskPhone(r.phone)}</td>
              <td className="numeric-cell">{formatInr(r.amountInr)}</td>
              <td>{r.reason}</td>
              <td>
                <span className={`badge ${r.status}`}>{titleCase(r.status)}</span>
                {r.decidedBy && <small className="muted"> by {r.decidedBy}</small>}
              </td>
              <td className="actions">
                {r.status === "pending_review" && rejecting !== r.id && (
                  <>
                    <button className="primary" disabled={busyId === r.id} onClick={() => act(r, () => api.approveRefund(r.id), `Refund ${r.id} approved.`)}>Approve</button>
                    <button disabled={busyId === r.id} onClick={() => setRejecting(r.id)}>Reject</button>
                  </>
                )}
                {rejecting === r.id && (
                  <div className="stack">
                    <input aria-label="Rejection reason" placeholder="Reason for the customer" value={reason} onChange={(e) => setReason(e.target.value)} />
                    <button className="danger" disabled={busyId === r.id || reason.trim().length < 3} onClick={() => act(r, () => api.rejectRefund(r.id, reason.trim()), `Refund ${r.id} rejected.`)}>Confirm reject</button>
                    <button onClick={() => setRejecting(null)}>Cancel</button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
