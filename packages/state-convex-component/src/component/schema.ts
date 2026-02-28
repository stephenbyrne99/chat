import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Component-local tables for subscriptions, distributed locks, and cache.
 * These tables stay isolated from the consuming app's own schema.
 */
export default defineSchema({
  subscriptions: defineTable({
    namespace: v.string(),
    threadId: v.string(),
  }).index("by_namespace_thread", ["namespace", "threadId"]),

  locks: defineTable({
    namespace: v.string(),
    threadId: v.string(),
    token: v.string(),
    expiresAt: v.number(),
  }).index("by_namespace_thread", ["namespace", "threadId"]),

  cache: defineTable({
    namespace: v.string(),
    key: v.string(),
    value: v.string(),
    expiresAt: v.optional(v.number()),
  }).index("by_namespace_key", ["namespace", "key"]),
});
