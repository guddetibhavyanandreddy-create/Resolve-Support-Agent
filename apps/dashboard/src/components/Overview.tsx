import type { Api } from "../api";
import { formatInr, percent } from "../format";
import { useLoad } from "../useLoad";

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="card stat">
      <span className="muted">{label}</span>
      <strong>{value}</strong>
      {hint && <small className="muted">{hint}</small>}
    </div>
  );
}

export function Overview({ api, refreshKey }: { api: Api; refreshKey: number }) {
  const { data, error, loading } = useLoad(() => api.stats(), [api, refreshKey]);
  if (loading && !data) return <p className="muted">Loading...</p>;
  if (error) return <p className="error">{error.message}</p>;
  if (!data) return null;
  const by = data.tickets.byStatus;
  return (
    <section>
      <div className="grid">
        <Stat label="Total tickets" value={data.tickets.total} />
        <Stat label="Open" value={by.open ?? 0} />
        <Stat label="Needs a human" value={by.escalated ?? 0} hint="Escalated tickets" />
        <Stat label="Resolved" value={by.resolved ?? 0} />
      </div>
      <div className="grid">
        <Stat label="Refunded" value={formatInr(data.refunds.refundedInr)} />
        <Stat label="Auto-approved refunds" value={data.refunds.autoApproved} hint="Handled by the agent" />
        <Stat label="Approved by your team" value={data.refunds.manuallyApproved} />
        <Stat label="Resolved without a human" value={percent(data.autoResolutionRate)} hint="Of all tickets" />
      </div>
    </section>
  );
}
