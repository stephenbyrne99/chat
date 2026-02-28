# @chat-adapter/state-convex

[![npm version](https://img.shields.io/npm/v/@chat-adapter/state-convex)](https://www.npmjs.com/package/@chat-adapter/state-convex)
[![npm downloads](https://img.shields.io/npm/dm/@chat-adapter/state-convex)](https://www.npmjs.com/package/@chat-adapter/state-convex)

Convex state adapter for [Chat SDK](https://chat-sdk.dev/docs). Recommended when you already use Convex and want chat state synced to your Convex deployment.

## Installation

```bash
npm install chat @chat-adapter/state-convex @chat-adapter/state-convex-component
```

## Usage

```typescript
import { Chat } from "chat";
import { createConvexState } from "@chat-adapter/state-convex";

const bot = new Chat({
  userName: "mybot",
  adapters: { /* ... */ },
  state: createConvexState({
    url: process.env.CONVEX_URL!,
  }),
});
```

`createConvexState()` auto-detects `CONVEX_URL` and `CONVEX_AUTH_TOKEN` from environment variables when omitted.

## Convex backend setup

Install the Convex backend package and wire it into your Convex app:

1. `app.use(@chat-adapter/state-convex-component)` in `convex/convex.config.ts`
2. Export HTTP wrapper functions from `convex/chatState.ts`

The adapter calls your Convex HTTP API at:

- Query: `chatState:queryState` (default)
- Mutation: `chatState:mutateState` (default)

You can override these paths via `queryPath` and `mutationPath`.

Full setup instructions are available at:

[chat-sdk.dev/docs/state/convex](https://chat-sdk.dev/docs/state/convex)

## License

MIT
