import { useEffect, useState, type FormEvent } from "react";
import type { Api } from "../api";
import { formatDate, maskPhone } from "../format";
import type { Conversation, ConversationMessage } from "../types";
import { useLoad } from "../useLoad";

export function Conversations({ api, refreshKey }: { api: Api; refreshKey: number }) {
  const { data, error, loading, reload } = useLoad(() => api.conversations(), [api, refreshKey]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = data?.find((conversation) => conversation.id === selectedId);
  const [reply, setReply] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const messages = useLoad(
    () => selected ? api.conversationMessages(selected.id) : Promise.resolve([] as ConversationMessage[]),
    [api, selected?.id, refreshKey],
  );

  useEffect(() => {
    setReply("");
    setActionError(null);
  }, [selectedId]);

  async function setTakeover(active: boolean) {
    if (!selected) return;
    setActionBusy(true);
    setActionError(null);
    try {
      await api.setConversationTakeover(selected.id, active);
      reload();
      messages.reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not update human takeover.");
    } finally {
      setActionBusy(false);
    }
  }

  async function sendReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !reply.trim()) return;
    setActionBusy(true);
    setActionError(null);
    try {
      await api.sendConversationMessage(selected.id, reply.trim());
      setReply("");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not send the reply.");
    } finally {
      messages.reload();
      reload();
      setActionBusy(false);
    }
  }

  if (loading && !data) return <p className="muted">Loading...</p>;
  if (error) return <p className="error">{error.message}</p>;
  if (!data || data.length === 0) return <p className="muted">No conversations yet.</p>;

  return (
    <section className="split">
      <div>
        <table>
          <thead>
            <tr><th>Conversation</th><th>Customer</th><th>Last message</th></tr>
          </thead>
          <tbody>
            {[...data].map((conversation) => (
              <tr
                key={conversation.id}
                className={conversation.id === selectedId ? "selected" : ""}
                onClick={() => setSelectedId(conversation.id)}
              >
                <td>{conversation.id}</td>
                <td>{maskPhone(conversation.phone)}</td>
                <td className="muted">
                  {conversation.lastMessageAt ? formatDate(conversation.lastMessageAt) : "No messages"}
                  {conversation.humanTakeover && <small className="badge">Human handling</small>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selected ? (
        <aside className="card detail">
          <div className="conversation-header">
            <h2>{selected.id}</h2>
            <small className="muted">{maskPhone(selected.phone)}</small>
          </div>
          <div className="actions">
            <button disabled={actionBusy} onClick={() => void setTakeover(!selected.humanTakeover)}>
              {selected.humanTakeover ? "Hand back to bot" : "Take over"}
            </button>
            {selected.humanTakeover && <small className="badge">Human handling</small>}
          </div>
          {actionError && <p className="error" role="alert">{actionError}</p>}
          {messages.loading && !messages.data && <p className="muted">Loading...</p>}
          {messages.error && <p className="error">{messages.error.message}</p>}
          {messages.data && messages.data.length === 0 && <p className="muted">No messages yet.</p>}
          {messages.data && messages.data.length > 0 && (
            <div className="chat">
              {messages.data.map((message) => (
                <div key={message.id} className={`chat-message ${message.sender}`}>
                  <div className="chat-meta">
                    <span>{message.sender}</span>
                    <span>{formatDate(message.createdAt)}</span>
                  </div>
                  <p>{message.text}</p>
                  {message.status === "failed" && <small className="chat-status error">Failed</small>}
                  {message.status === "pending" && <small className="chat-status muted">Pending</small>}
                </div>
              ))}
            </div>
          )}
          {selected.humanTakeover && (
            <form className="stack" onSubmit={(event) => void sendReply(event)}>
              <label htmlFor="conversation-reply">Reply as human</label>
              <textarea
                id="conversation-reply"
                value={reply}
                onChange={(event) => setReply(event.target.value)}
                maxLength={4096}
                rows={3}
              />
              <button className="primary" type="submit" disabled={actionBusy || !reply.trim()}>
                Send
              </button>
            </form>
          )}
        </aside>
      ) : <aside className="card detail muted">Select a conversation to view the chat.</aside>}
    </section>
  );
}
