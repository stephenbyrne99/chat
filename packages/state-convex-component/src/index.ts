import type { FunctionReference } from "convex/server";
import { mutationGeneric, queryGeneric } from "convex/server";
import { v } from "convex/values";

const queryArgs = {
  namespace: v.string(),
  op: v.string(),
  threadId: v.optional(v.string()),
  key: v.optional(v.string()),
  now: v.optional(v.number()),
};

const mutationArgs = {
  namespace: v.string(),
  op: v.string(),
  threadId: v.optional(v.string()),
  key: v.optional(v.string()),
  token: v.optional(v.string()),
  ttlMs: v.optional(v.number()),
  value: v.optional(v.string()),
  now: v.optional(v.number()),
};

/**
 * Public function references exposed by the installed component instance.
 */
export interface ChatStateComponentFunctions {
  mutateState: FunctionReference<"mutation">;
  queryState: FunctionReference<"query">;
}

/**
 * Create public HTTP-accessible Convex functions that proxy to the component.
 *
 * Component functions are internal to the app runtime, so external callers
 * (like @chat-adapter/state-convex via Convex HTTP API) need app-level wrappers.
 */
export function createChatStateHttpApi(component: ChatStateComponentFunctions) {
  const queryState = queryGeneric({
    args: queryArgs,
    handler: async (ctx, args) => {
      return ctx.runQuery(component.queryState, args);
    },
  });

  const mutateState = mutationGeneric({
    args: mutationArgs,
    handler: async (ctx, args) => {
      return ctx.runMutation(component.mutateState, args);
    },
  });

  return { queryState, mutateState };
}

export function createChatStateHttpPaths(moduleName = "chatState"): {
  mutationPath: string;
  queryPath: string;
} {
  return {
    queryPath: `${moduleName}:queryState`,
    mutationPath: `${moduleName}:mutateState`,
  };
}
