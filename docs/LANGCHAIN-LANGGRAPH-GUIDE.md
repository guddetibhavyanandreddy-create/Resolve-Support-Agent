# LangChain and LangGraph, explained through this project

## The one-minute version

- **LangChain** is a toolbox of building blocks for LLM apps: a common interface to models (Claude, GPT...), a standard way to define **tools**, message types, and helpers like message trimming.
- **LangGraph** is a framework for the **control flow** of an agent. You describe the agent as a **graph**: nodes do work, edges decide what runs next, and a **checkpointer** remembers state between runs.

Rule of thumb: LangChain = the parts, LangGraph = how the parts are wired together.

## Before and after

Earlier versions of this project had a hand-written loop in `agent.ts`:

```
call model -> did it ask for a tool? -> run tool -> add result -> call model again ... (max 5 times)
```

That loop is exactly what LangGraph expresses as a graph, with less code and more features:

```mermaid
flowchart LR
  S((START)) --> A[agent node\ncalls Claude]
  A -->|tool calls?| T[tools node\nruns our tools]
  T --> A
  A -->|no tool calls| E((END))
```

## Where each concept lives in the code

| Concept | What it is | In this project |
| --- | --- | --- |
| **Chat model** | A model behind a common interface | `ChatAnthropic` in `src/index.ts` |
| **Messages** | `HumanMessage`, `AIMessage`, `SystemMessage`, `ToolMessage` | Used throughout `src/agent/graph.ts` |
| **Tool** | A function the model may call, with a zod schema | `createLangChainTools` in `src/agent/tools.ts` |
| **State** | Data flowing through the graph | `MessagesAnnotation` (a list of messages) |
| **Node** | A function that reads state and returns updates | `callModel` and `ToolNode` in `graph.ts` |
| **Edge** | What runs next | `addEdge`, `addConditionalEdges(..., toolsCondition)` |
| **Checkpointer** | Saves state per conversation (`thread_id`) | `MemorySaver`, thread id = customer's phone number |
| **Config** | Per-run settings passed into nodes and tools | `configurable: { thread_id, phone, now }` |
| **Recursion limit** | Safety cap on graph steps | `RECURSION_LIMIT = 12` |

## Why this matters for safety

The tools receive the customer's phone number from `config.configurable.phone`, which the **webhook** sets. The model only controls the tool's arguments, so it can never act on another customer's data, even if a prompt injection tells it to.

## Read the code in this order

1. `src/agent/tools.ts` - what the model can do (schemas, descriptions, the `executeTool` rules)
2. `src/agent/graph.ts` - how the loop is wired (about 70 lines)
3. `tests/agent.test.ts` - how a fake model drives the whole graph offline
4. `src/services/resolution.ts` - business rules the model cannot override

## Exercises to learn by changing things

1. Add a new tool, for example `get_store_hours`, and watch it appear in the graph with no other change.
2. Add a node that checks the customer's message for abuse before calling the model (`addNode`, `addEdge`).
3. Set `LANGSMITH_TRACING=true` plus a LangSmith key and view every step of a conversation as a trace.
4. Replace `MemorySaver` with a Postgres checkpointer so conversations survive restarts.

## Next LangGraph feature to adopt: human-in-the-loop

LangGraph can **pause** a run with `interrupt()` and resume it later with a human's decision. Today, refunds above the limit are handled by the admin API outside the graph. A natural upgrade: the graph pauses at the refund node, a manager approves, and the same graph run continues.
