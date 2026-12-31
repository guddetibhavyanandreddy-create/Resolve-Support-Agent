export function ServerRequestState({
  waking,
  retryExhausted,
  onRetry,
}: {
  waking: boolean;
  retryExhausted: boolean;
  onRetry: () => void;
}) {
  if (waking) {
    return (
      <div className="server-request-state page-state" role="status">
        <span className="server-request-spinner" aria-hidden="true" />
        <span>Waking up the server. This can take up to a minute.</span>
      </div>
    );
  }
  if (retryExhausted) {
    return (
      <div className="server-request-state page-state error-state" role="alert">
        <p>We couldn't reach the server. Check your connection and try again.</p>
        <button type="button" onClick={onRetry}>Retry</button>
      </div>
    );
  }
  return null;
}
