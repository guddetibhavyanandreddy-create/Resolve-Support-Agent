import { useState } from "react";
import { ApiError, createApi } from "../api";
import { Logo } from "./Logo";

export function Login({ onLogin }: { onLogin: (key: string) => void }) {
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await createApi(key.trim()).stats(); // a cheap call that proves the key works
      onLogin(key.trim());
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setError("That key was not accepted.");
      else if (err instanceof ApiError && err.status === 503) setError("The API has no ADMIN_API_KEY set. Add one to apps/api/.env and restart it.");
      else setError("Could not reach the API. Is it running on port 3000?");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <form className="card" onSubmit={submit}>
        <Logo variant="login" />
        <h1>Sign in</h1>
        <p className="muted">Sign in with the admin key from your API's .env file.</p>
        <label htmlFor="key">Admin key</label>
        <input id="key" type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy || key.trim().length < 8}>{busy ? "Checking..." : "Sign in"}</button>
      </form>
    </main>
  );
}
