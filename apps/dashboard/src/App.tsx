import { useCallback, useMemo, useState } from "react";
import { ApiError, createApi } from "./api";
import { Login } from "./components/Login";
import { Overview } from "./components/Overview";
import { Refunds } from "./components/Refunds";
import { Tickets } from "./components/Tickets";
import { Conversations } from "./components/Conversations";
import type { ActionResult } from "./types";

const STORAGE_KEY = "resolveai-admin-key";
type Tab = "overview" | "conversations" | "tickets" | "refunds";
type Notice = { kind: "ok" | "warn" | "error"; text: string };

export default function App() {
  const [adminKey, setAdminKey] = useState(() => sessionStorage.getItem(STORAGE_KEY) ?? "");
  const [tab, setTab] = useState<Tab>("overview");
  const [refreshKey, setRefreshKey] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);

  const signOut = useCallback(() => {
    sessionStorage.removeItem(STORAGE_KEY);
    setAdminKey("");
  }, []);

  const api = useMemo(() => (adminKey ? createApi(adminKey, { onUnauthorized: signOut }) : null), [adminKey, signOut]);

  if (!api) {
    return (
      <Login
        onLogin={(key) => {
          sessionStorage.setItem(STORAGE_KEY, key); // sessionStorage clears when the tab closes
          setAdminKey(key);
        }}
      />
    );
  }

  const onResult = (result: ActionResult, doneText: string) =>
    setNotice(
      result.notified
        ? { kind: "ok", text: `${doneText} The customer was notified on WhatsApp.` }
        : { kind: "warn", text: `${doneText} Saved, but the WhatsApp message could not be sent (outside the 24-hour window a template is needed).` },
    );
  const onError = (err: unknown) => setNotice({ kind: "error", text: err instanceof ApiError || err instanceof Error ? err.message : "Something went wrong." });

  return (
    <div className="app">
      <header>
        <h1>ResolveAI Console</h1>
        <nav>
          {(["overview", "conversations", "tickets", "refunds"] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? "tab active" : "tab"} onClick={() => setTab(t)}>
              {t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </nav>
        <div className="header-actions">
          <button onClick={() => setRefreshKey((k) => k + 1)}>Refresh</button>
          <button onClick={signOut}>Sign out</button>
        </div>
      </header>

      {notice && (
        <p className={`notice ${notice.kind}`} role="status">
          {notice.text} <button className="link" onClick={() => setNotice(null)}>Dismiss</button>
        </p>
      )}

      <main>
        {tab === "overview" && <Overview api={api} refreshKey={refreshKey} />}
        {tab === "conversations" && <Conversations api={api} refreshKey={refreshKey} />}
        {tab === "tickets" && <Tickets api={api} refreshKey={refreshKey} onResult={onResult} onError={onError} />}
        {tab === "refunds" && <Refunds api={api} refreshKey={refreshKey} onResult={onResult} onError={onError} />}
      </main>
    </div>
  );
}
