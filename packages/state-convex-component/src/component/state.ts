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

async function findSubscription(
  ctx: { db: { query: (table: string) => any } },
  namespace: string,
  threadId: string
) {
  const matches = await ctx.db
    .query("subscriptions")
    .filter((q: any) =>
      q.and(
        q.eq(q.field("namespace"), namespace),
        q.eq(q.field("threadId"), threadId)
      )
    )
    .take(1);
  return matches[0] ?? null;
}

async function findLock(
  ctx: { db: { query: (table: string) => any } },
  namespace: string,
  threadId: string
) {
  const matches = await ctx.db
    .query("locks")
    .filter((q: any) =>
      q.and(
        q.eq(q.field("namespace"), namespace),
        q.eq(q.field("threadId"), threadId)
      )
    )
    .take(1);
  return matches[0] ?? null;
}

async function findCache(
  ctx: { db: { query: (table: string) => any } },
  namespace: string,
  key: string
) {
  const matches = await ctx.db
    .query("cache")
    .filter((q: any) =>
      q.and(
        q.eq(q.field("namespace"), namespace),
        q.eq(q.field("key"), key)
      )
    )
    .take(1);
  return matches[0] ?? null;
}

function requireString(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function requireNumber(value: number | undefined, name: string): number {
  if (value === undefined) {
    throw new Error(`${name} is required`);
  }
  return value;
}

/**
 * Internal component query entrypoint used by the public HTTP wrappers.
 */
export const queryState = queryGeneric({
  args: queryArgs,
  handler: async (ctx, args) => {
    switch (args.op) {
      case "healthcheck":
        return { ok: true };

      case "isSubscribed": {
        const threadId = requireString(args.threadId, "threadId");
        const doc = await findSubscription(ctx, args.namespace, threadId);
        return !!doc;
      }

      case "getCache": {
        const key = requireString(args.key, "key");
        const now = args.now ?? Date.now();
        const doc = await findCache(ctx, args.namespace, key);

        if (!doc) {
          return { value: null, expiresAt: null };
        }

        if (doc.expiresAt !== undefined && doc.expiresAt <= now) {
          return { value: null, expiresAt: doc.expiresAt };
        }

        return { value: doc.value, expiresAt: doc.expiresAt ?? null };
      }

      default:
        throw new Error(`Unknown query op: ${args.op}`);
    }
  },
});

/**
 * Internal component mutation entrypoint used by the public HTTP wrappers.
 */
export const mutateState = mutationGeneric({
  args: mutationArgs,
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();

    switch (args.op) {
      case "subscribe": {
        const threadId = requireString(args.threadId, "threadId");
        const existing = await findSubscription(ctx, args.namespace, threadId);
        if (!existing) {
          await ctx.db.insert("subscriptions", {
            namespace: args.namespace,
            threadId,
          });
        }
        return null;
      }

      case "unsubscribe": {
        const threadId = requireString(args.threadId, "threadId");
        const existing = await findSubscription(ctx, args.namespace, threadId);
        if (existing) {
          await ctx.db.delete(existing._id);
        }
        return null;
      }

      case "acquireLock": {
        const threadId = requireString(args.threadId, "threadId");
        const token = requireString(args.token, "token");
        const ttlMs = requireNumber(args.ttlMs, "ttlMs");

        const existing = await findLock(ctx, args.namespace, threadId);

        if (existing && existing.expiresAt > now) {
          return { acquired: false, expiresAt: null };
        }

        if (existing) {
          await ctx.db.delete(existing._id);
        }

        const expiresAt = now + ttlMs;
        await ctx.db.insert("locks", {
          namespace: args.namespace,
          threadId,
          token,
          expiresAt,
        });
        return { acquired: true, expiresAt };
      }

      case "releaseLock": {
        const threadId = requireString(args.threadId, "threadId");
        const token = requireString(args.token, "token");
        const existing = await findLock(ctx, args.namespace, threadId);

        if (existing && existing.token === token) {
          await ctx.db.delete(existing._id);
        }

        return null;
      }

      case "extendLock": {
        const threadId = requireString(args.threadId, "threadId");
        const token = requireString(args.token, "token");
        const ttlMs = requireNumber(args.ttlMs, "ttlMs");
        const existing = await findLock(ctx, args.namespace, threadId);

        if (!existing || existing.token !== token || existing.expiresAt <= now) {
          return { extended: false, expiresAt: null };
        }

        const expiresAt = now + ttlMs;
        await ctx.db.patch(existing._id, { expiresAt });
        return { extended: true, expiresAt };
      }

      case "setCache": {
        const key = requireString(args.key, "key");
        const value = requireString(args.value, "value");
        const expiresAt =
          args.ttlMs !== undefined ? now + requireNumber(args.ttlMs, "ttlMs") : undefined;

        const existing = await findCache(ctx, args.namespace, key);

        if (existing) {
          await ctx.db.delete(existing._id);
        }

        await ctx.db.insert("cache", {
          namespace: args.namespace,
          key,
          value,
          ...(expiresAt !== undefined ? { expiresAt } : {}),
        });

        return null;
      }

      case "deleteCache": {
        const key = requireString(args.key, "key");
        const existing = await findCache(ctx, args.namespace, key);

        if (existing) {
          await ctx.db.delete(existing._id);
        }

        return null;
      }

      default:
        throw new Error(`Unknown mutation op: ${args.op}`);
    }
  },
});
