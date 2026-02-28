---
name: convex-component-authoring
description: >
  Author and integrate Convex components for Chat SDK state persistence.
  Use when setting up or modifying the Convex backend for @chat-adapter/state-convex,
  including npm-installable component packaging, Convex app wiring, and HTTP wrapper exports.
  Triggers on "convex component", "state-convex", "chatState", "convex backend setup",
  "createChatStateHttpApi", and "convex.config.js".
---

# Convex Component Authoring

Use this workflow when implementing or updating the Convex backend side for Chat SDK state.

## Always verify docs first

Before coding, load current Convex docs:

- `https://docs.convex.dev/components`
- `https://docs.convex.dev/components/authoring`
- `https://docs.convex.dev/llms.txt` (for quick index/context)

Do not assume API details without checking these pages.

## Reference architecture (Chat SDK)

Two packages are used together:

1. `@chat-adapter/state-convex`
2. `@chat-adapter/state-convex-component`

`state-convex-component` provides:

- Isolated component tables (`subscriptions`, `locks`, `cache`)
- Internal component functions (`queryState`, `mutateState`)
- A helper to generate app-level HTTP wrappers: `createChatStateHttpApi(...)`

`state-convex` calls app-level wrapper functions over Convex HTTP API:

- `chatState:queryState` (default)
- `chatState:mutateState` (default)

## Required app integration steps

### 1) Install component in Convex app

In `convex/convex.config.ts`:

- `import chatStateComponent from "@chat-adapter/state-convex-component/convex.config.js"`
- `app.use(chatStateComponent, { name: "chatState" })`

### 2) Export app-level wrappers (HTTP-accessible)

In `convex/chatState.ts`:

- `import { components } from "./_generated/api"`
- `import { createChatStateHttpApi } from "@chat-adapter/state-convex-component"`
- `export const { queryState, mutateState } = createChatStateHttpApi(components.chatState)`

Important: Component functions are internal; wrappers are required for external HTTP callers.

### 3) Configure Chat SDK adapter

In bot setup:

- `createConvexState({ url: process.env.CONVEX_URL })`
- Optional: `authToken`, `queryPath`, `mutationPath`, `keyPrefix`

If wrapper module name changes, use:

- `createChatStateHttpPaths("moduleName")`

## Component authoring rules

- Keep component schema isolated from app tables.
- Maintain atomic lock semantics for acquire/release/extend operations.
- Keep cache TTL behavior explicit and deterministic.
- Preserve idempotency for `subscribe`/`unsubscribe`.
- Prefer clear, operation-based mutation/query dispatch (`op` field).

## Package authoring rules

- Publish Convex component entrypoint via `./convex.config(.js)` export.
- Include `@convex-dev/component-source` export condition for source mapping.
- Declare `convex` as a peer dependency.
- Keep build output ESM and include `.d.ts` declarations.

## Safety constraints

- Never run `npx convex deploy` unless explicitly requested.
- Never run git commands unless explicitly requested.
