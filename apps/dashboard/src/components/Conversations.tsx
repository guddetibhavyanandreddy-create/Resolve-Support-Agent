import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Api } from "../api";
import { maskPhone } from "../format";
import type { Conversation, ConversationMessage } from "../types";
import { useLoad } from "../useLoad";
import { ServerRequestState } from "./ServerRequestState";

type ConversationFilter = "all" | "bot" | "human";

function messageDayKey(value: string) {
  const date = new Date(value);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function messageDay(value: string) {
  return new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

function messageTime(value: string) {
  return new Date(value).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase();
}

export function Conversations({
  api,
  refreshKey,
  initialSelectedId = null,
}: {
  api: Api;
  refreshKey: number;
  initialSelectedId?: string | null;
}) {
  const { data, error, loading, waking, retryExhausted, reload } = useLoad(
    (options) => api.conversations(options),
    [api, refreshKey],
  );
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const selected = data?.find((conversation) => conversation.id === selectedId);
  const [filter, setFilter] = useState<ConversationFilter>("all");
  const [reply, setReply] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const messages = useLoad(
    (options) => selected ? api.conversationMessages(selected.id, options) : Promise.resolve([] as ConversationMessage[]),
    [api, selected?.id, refreshKey],
  );
  const newestMessageRef = useRef<HTMLDivElement>(null);
  const filteredConversations = (data ?? []).filter((conversation) => {
    if (filter === "human") return conversation.humanTakeover;
    if (filter === "bot") return !conversation.humanTakeover;
    return true;
  });
  const chatMessages = [...(messages.data ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  useEffect(() => {
    setReply("");
    setActionError(null);
  }, [selectedId]);

  useEffect(() => {
    newestMessageRef.current?.scrollIntoView?.({ block: "end", behavior: "smooth" });
  }, [selected?.id, chatMessages.length]);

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

  if (loading && !data && !waking) return <p className="conversation-state" role="status">Loading conversations...</p>;
  if (waking && !data) return <ServerRequestState waking={waking} retryExhausted={retryExhausted} onRetry={reload} />;
  if (error && !data && retryExhausted) {
    return <ServerRequestState waking={waking} retryExhausted={retryExhausted} onRetry={reload} />;
  }
  if (error && !data) {
    return (
      <div className="conversation-state card" role="alert">
        <p>{error.message}</p>
        <button onClick={reload}>Retry</button>
      </div>
    );
  }
  if (!data || data.length === 0) {
    return <p className="conversation-state" role="status">No conversations yet.</p>;
  }

  return (
    <section className={`conversation-layout${selected ? " has-selection" : ""}`} aria-label="Conversations and chat">
      <div className="card conversation-list-panel" aria-label="Conversation list">
        <ServerRequestState waking={waking} retryExhausted={retryExhausted} onRetry={reload} />
        <div className="conversation-filters" role="group" aria-label="Filter conversations">
          {(["all", "bot", "human"] as ConversationFilter[]).map((value) => (
            <button
              key={value}
              type="button"
              className={`conversation-filter${filter === value ? " active" : ""}`}
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {value === "all" ? "All" : value === "bot" ? "Bot" : "Human"}
            </button>
          ))}
        </div>
        {error && !retryExhausted && (
          <div className="conversation-inline-error" role="alert">
            <span>{error.message}</span>
            <button onClick={reload}>Retry</button>
          </div>
        )}
        <div className="conversation-list">
          {filteredConversations.map((conversation: Conversation) => (
            <button
              key={conversation.id}
              type="button"
              className={`conversation-row ${conversation.id === selectedId ? "selected" : ""}`}
              aria-pressed={conversation.id === selectedId}
              aria-label={`${maskPhone(conversation.phone)}, ${conversation.id}, ${conversation.humanTakeover ? "Human" : "Bot"}`}
              onClick={() => setSelectedId(conversation.id)}
            >
              <span className="conversation-row-customer">
                <span className="conversation-phone">{maskPhone(conversation.phone)}</span>
                <span className="conversation-id">{conversation.id}</span>
              </span>
              <span className="conversation-row-last">
                <span className="conversation-last-message">
                  {conversation.lastMessageAt ? messageTime(conversation.lastMessageAt) : "No messages"}
                </span>
                <span className={`badge conversation-status ${conversation.humanTakeover ? "human" : "bot"}`}>
                  {conversation.humanTakeover ? "Human" : "Bot"}
                </span>
              </span>
            </button>
          ))}
          {filteredConversations.length === 0 && (
            <p className="conversation-list-empty" role="status">No {filter === "all" ? "" : `${filter}-handling `}conversations.</p>
          )}
        </div>
      </div>

      {selected ? (
        <section className="card conversation-detail" aria-label={`Chat with ${maskPhone(selected.phone)}`}>
          <div className="conversation-detail-heading">
            <div>
              <button className="conversation-back" type="button" onClick={() => setSelectedId(null)}>Back to conversations</button>
              <div className="conversation-title-line">
                <h2>{maskPhone(selected.phone)}</h2>
                <span className={`badge conversation-status ${selected.humanTakeover ? "human" : "bot"}`}>
                  {selected.humanTakeover ? "Human handling" : "Bot handling"}
                </span>
              </div>
              <small className="muted">{selected.id} on WhatsApp</small>
            </div>
            <div className="actions conversation-takeover">
              <button
                className={selected.humanTakeover ? "outlined" : "primary"}
                disabled={actionBusy}
                onClick={() => void setTakeover(!selected.humanTakeover)}
              >
                {selected.humanTakeover ? "Hand back to bot" : "Take over"}
              </button>
            </div>
          </div>

          {actionError && <p className="error conversation-action-error" role="alert">{actionError}</p>}
          <ServerRequestState
            waking={messages.waking}
            retryExhausted={messages.retryExhausted}
            onRetry={messages.reload}
          />
          {messages.error && !messages.retryExhausted && (
            <div className="conversation-inline-error" role="alert">
              <span>{messages.error.message}</span>
              <button onClick={messages.reload}>Retry</button>
            </div>
          )}

          <div className="chat" aria-label="Conversation messages">
            {messages.loading && !messages.data && !messages.waking && <p className="conversation-state muted" role="status">Loading messages...</p>}
            {messages.data?.length === 0 && !messages.loading && <p className="conversation-state muted" role="status">No messages yet.</p>}
            {chatMessages.map((message, index) => {
              const previous = chatMessages[index - 1];
              const dayChanged = !previous || messageDayKey(previous.createdAt) !== messageDayKey(message.createdAt);
              const sender = message.sender === "bot" ? "Bot" : message.sender === "human" ? "Human" : "Customer";
              return (
                <div className="chat-message-group" key={message.id}>
                  {dayChanged && <div className="chat-day">{messageDay(message.createdAt)}</div>}
                  <div className={`chat-entry ${message.sender}${message.status === "failed" ? " failed" : ""}`}>
                    <div
                      ref={index === chatMessages.length - 1 ? newestMessageRef : undefined}
                      className="chat-bubble"
                    >
                      {message.text}
                    </div>
                    <div className="chat-message-caption">
                      <span>{sender}, {messageTime(message.createdAt)}</span>
                      {message.status === "failed" && <span className="chat-delivery-failed">Not delivered</span>}
                      {message.status === "pending" && <span>Pending</span>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {selected.humanTakeover ? (
            <form className="conversation-composer" onSubmit={(event) => void sendReply(event)}>
              <p className="conversation-composer-note">The bot is paused. Your reply goes to the customer on WhatsApp.</p>
              <div className="conversation-composer-controls">
                <textarea
                  id="conversation-reply"
                  aria-label="Reply as human"
                  value={reply}
                  onChange={(event) => setReply(event.target.value)}
                  maxLength={4096}
                  rows={2}
                />
                <button className="primary" type="submit" disabled={actionBusy || !reply.trim()}>
                  Send
                </button>
              </div>
            </form>
          ) : (
            <div className="conversation-bot-note">
              The bot is replying to this customer. Take over to write a message yourself.
            </div>
          )}
        </section>
      ) : (
        <aside className="card conversation-detail conversation-unselected" aria-label="Conversation chat">
          <p className="muted">Select a conversation to view the chat.</p>
        </aside>
      )}
    </section>
  );
}
