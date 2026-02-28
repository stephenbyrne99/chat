# @chat-adapter/state-convex-component

Convex component package for `@chat-adapter/state-convex`.

Use this package in your Convex project so chat subscriptions, locks, and cache live in Convex tables, then expose HTTP-accessible wrapper functions for the state adapter.

## Installation

```bash
npm install @chat-adapter/state-convex @chat-adapter/state-convex-component
```

## 1) Install the component in your Convex app

```typescript
// convex/convex.config.ts
import { defineApp } from "convex/server";
import chatStateComponent from "@chat-adapter/state-convex-component/convex.config.js";

const app = defineApp();

app.use(chatStateComponent, { name: "chatState" });

export default app;
```

## 2) Add app-level HTTP wrappers

Component functions are internal, so expose wrappers in your app module:

```typescript
// convex/chatState.ts
import { components } from "./_generated/api";
import { createChatStateHttpApi } from "@chat-adapter/state-convex-component";

export const { queryState, mutateState } = createChatStateHttpApi(
  components.chatState
);
```

## 3) Configure the Chat SDK state adapter

```typescript
import { createConvexState } from "@chat-adapter/state-convex";

const state = createConvexState({
  url: process.env.CONVEX_URL!,
  // queryPath/mutationPath default to:
  // "chatState:queryState" and "chatState:mutateState"
});
```

If your wrapper module name is different from `chatState`, use:

```typescript
import { createChatStateHttpPaths } from "@chat-adapter/state-convex-component";

const paths = createChatStateHttpPaths("myModule");
// { queryPath: "myModule:queryState", mutationPath: "myModule:mutateState" }
```

Then pass `paths.queryPath` and `paths.mutationPath` to `createConvexState(...)`.
