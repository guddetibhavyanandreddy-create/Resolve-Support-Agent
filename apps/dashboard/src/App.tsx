import { useCallback, useMemo, useState } from "react";
import { ApiError, createApi } from "./api";
import { Login } from "./components/Login";
import { Overview } from "./components/Overview";
import { Refunds } from "./components/Refunds";
import { Tickets } from "./components/Tickets";
import { Conversations } from "./components/Conversations";
import { Logo } from "./components/Logo";
import type { ActionResult } from "./types";

const STORAGE_KEY = "resolveai-admin-key";
type Tab = "overview" | "conversations" | "tickets" | "refunds";
type Notice = { kind: "ok" | "warn" | "error"; text: string };

export default function App() {
  const [adminKey, setAdminKey] = useState(() => sessionStorage.getItem(STORAGE_KEY) ?? "");
  const [tab, setTab] = useState<Tab>("overview");
  const [overviewConversationId, setOverviewConversationId] = useState<string | null>(null);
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
  const pageTitles: Record<Tab, string> = {
    overview: "Overview",
    conversations: "Conversations",
    tickets: "Tickets",
    refunds: "Refunds",
  };
  const tabs: Tab[] = ["overview", "conversations", "tickets", "refunds"];
  const viewAllConversations = () => {
    setOverviewConversationId(null);
    setTab("conversations");
  };
  const openOverviewConversation = (id: string) => {
    setOverviewConversationId(id);
    setTab("conversations");
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Logo />
        <nav className="sidebar-nav" aria-label="Main navigation">
          {tabs.map((t) => (
            <button
              key={t}
              className={`sidebar-item${tab === t ? " active" : ""}`}
              aria-current={tab === t ? "page" : undefined}
              onClick={() => {
                if (t === "conversations") setOverviewConversationId(null);
                setTab(t);
              }}
            >
              <NavIcon name={t} />
              <span>{pageTitles[t]}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className="sidebar-item sign-out" onClick={signOut}>
            <NavIcon name="signout" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <div className={`workspace${tab === "conversations" ? " conversation-workspace" : ""}`}>
        <div className="page-header">
          <h1>{pageTitles[tab]}</h1>
          <button onClick={() => setRefreshKey((k) => k + 1)}>Refresh</button>
        </div>

        <main className="page-content">
          {notice && (
            <p className={`notice ${notice.kind}`} role="status">
              {notice.text} <button className="link" onClick={() => setNotice(null)}>Dismiss</button>
            </p>
          )}
          {tab === "overview" && (
            <Overview
              api={api}
              refreshKey={refreshKey}
              onViewAll={viewAllConversations}
              onOpenConversation={openOverviewConversation}
            />
          )}
          {tab === "conversations" && (
            <Conversations api={api} refreshKey={refreshKey} initialSelectedId={overviewConversationId} />
          )}
          {tab === "tickets" && <Tickets api={api} refreshKey={refreshKey} onResult={onResult} onError={onError} />}
          {tab === "refunds" && <Refunds api={api} refreshKey={refreshKey} onResult={onResult} onError={onError} />}
        </main>
      </div>
    </div>
  );
}

function NavIcon({ name }: { name: Tab | "signout" }) {
  const common = {
    width: 20,
    height: 20,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };
  if (name === "overview") {
    return <svg {...common}><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></svg>;
  }
  if (name === "conversations") {
    return <svg {...common}><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H7l-4 2v-6a7.5 7.5 0 1 1 17-3.5Z" /><path d="M8 11h8M8 14h5" /></svg>;
  }
  if (name === "tickets") {
    return <svg {...common}><path d="M8 4.5h8M9 3h6v3H9z" /><path d="M7 4.5H5.5A1.5 1.5 0 0 0 4 6v14a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 20V6a1.5 1.5 0 0 0-1.5-1.5H17" /><path d="M8 11h8M8 15h8" /></svg>;
  }
  if (name === "refunds") {
    return <svg {...common}><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.5 9a7 7 0 0 1 11.7-2L20 12M4 12l2.8 5a7 7 0 0 0 11.7-2" /><path d="M12 8.5v7M14 10h-3a1.5 1.5 0 0 0 0 3h2a1.5 1.5 0 0 1 0 3h-3" /></svg>;
  }
  return <svg {...common}><path d="M10 17l5-5-5-5M15 12H4" /><path d="M13 4h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5" /></svg>;
}
