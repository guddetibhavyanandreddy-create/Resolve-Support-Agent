import { useEffect, useRef, useState } from "react";
import { ApiError, createApi } from "../api";
import { Logo } from "./Logo";
import { ServerRequestState } from "./ServerRequestState";

export function Login({ onLogin }: { onLogin: (key: string) => void }) {
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [waking, setWaking] = useState(false);
  const [retryExhausted, setRetryExhausted] = useState(false);
  const requestController = useRef<AbortController | null>(null);

  useEffect(() => () => requestController.current?.abort(), []);

  async function checkKey() {
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    let retried = false;
    setBusy(true);
    setError("");
    setWaking(false);
    setRetryExhausted(false);
    try {
      await createApi(key.trim()).stats({
        signal: controller.signal,
        onRetry: () => {
          retried = true;
          setWaking(true);
        },
      }); // a cheap call that proves the key works
      onLogin(key.trim());
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof ApiError && err.status === 401) setError("That key was not accepted.");
      else if (retried && !(err instanceof ApiError && err.status === 429)) setRetryExhausted(true);
      else if (err instanceof ApiError && err.status === 503) setError("The API has no ADMIN_API_KEY set. Add one to apps/api/.env and restart it.");
      else setError("Could not reach the API. Is it running on port 3000?");
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
        setWaking(false);
      }
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    void checkKey();
  }

  return (
    <main className="login">
      <form className="card" onSubmit={submit}>
        <Logo variant="login" />
        <h1>Sign in</h1>
        <p className="muted">Sign in with the admin key from your API's .env file.</p>
        <label htmlFor="key">Admin key</label>
        <input id="key" type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
        {(waking || retryExhausted) && (
          <ServerRequestState waking={waking} retryExhausted={retryExhausted} onRetry={() => void checkKey()} />
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy || key.trim().length < 8}>{busy ? "Checking..." : "Sign in"}</button>
      </form>
    </main>
  );
}
