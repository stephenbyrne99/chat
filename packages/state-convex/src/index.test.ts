import type { Logger } from "chat";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConvexStateAdapter, createConvexState } from "./index";

interface MockLockRecord {
  expiresAt: number;
  token: string;
}

interface MockCacheRecord {
  expiresAt: number | null;
  value: string;
}

interface MockConvexStore {
  cache: Map<string, MockCacheRecord>;
  locks: Map<string, MockLockRecord>;
  subscriptions: Set<string>;
}

interface MockConvexFetchOptions {
  expectedMutationPath?: string;
  expectedQueryPath?: string;
  requiredAuthHeader?: string;
}

const mockLogger: Logger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

function createMockConvexFetch(options?: MockConvexFetchOptions): {
  fetch: typeof fetch;
  store: MockConvexStore;
} {
  const store: MockConvexStore = {
    subscriptions: new Set<string>(),
    locks: new Map<string, MockLockRecord>(),
    cache: new Map<string, MockCacheRecord>(),
  };

  const fetchMock = vi.fn(
    async (
      input: string | URL | globalThis.Request,
      init?: RequestInit
    ): Promise<Response> => {
      const endpoint = input.toString();
      const isQuery = endpoint.endsWith("/api/query");
      const isMutation = endpoint.endsWith("/api/mutation");

      if (!isQuery && !isMutation) {
        return new Response("not found", { status: 404 });
      }

      const headers = new Headers(init?.headers);

      if (options?.requiredAuthHeader) {
        const actualHeader = headers.get("Authorization");
        if (actualHeader !== options.requiredAuthHeader) {
          return new Response("unauthorized", { status: 401 });
        }
      }

      const rawBody = init?.body;
      if (typeof rawBody !== "string") {
        return new Response("invalid body", { status: 400 });
      }

      const body = JSON.parse(rawBody) as {
        args: Record<string, unknown>;
        path: string;
      };

      if (isQuery && options?.expectedQueryPath) {
        expect(body.path).toBe(options.expectedQueryPath);
      }
      if (isMutation && options?.expectedMutationPath) {
        expect(body.path).toBe(options.expectedMutationPath);
      }

      const args = body.args;
      const namespace = asString(args.namespace);
      const op = asString(args.op);

      const success = <T>(value: T): Response =>
        new Response(JSON.stringify({ status: "success", value }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });

      if (isQuery) {
        switch (op) {
          case "healthcheck":
            return success({ ok: true });
          case "isSubscribed": {
            const threadId = asString(args.threadId);
            return success(store.subscriptions.has(`${namespace}:${threadId}`));
          }
          case "getCache": {
            const key = asString(args.key);
            const now = asNumber(args.now);
            const record = store.cache.get(`${namespace}:${key}`);
            if (!record) {
              return success({ value: null, expiresAt: null });
            }
            if (record.expiresAt !== null && record.expiresAt <= now) {
              return success({ value: null, expiresAt: record.expiresAt });
            }
            return success(record);
          }
          default:
            return new Response(
              JSON.stringify({
                status: "error",
                errorMessage: `Unknown query op: ${op}`,
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
        }
      }

      switch (op) {
        case "subscribe": {
          const threadId = asString(args.threadId);
          store.subscriptions.add(`${namespace}:${threadId}`);
          return success(null);
        }
        case "unsubscribe": {
          const threadId = asString(args.threadId);
          store.subscriptions.delete(`${namespace}:${threadId}`);
          return success(null);
        }
        case "acquireLock": {
          const threadId = asString(args.threadId);
          const token = asString(args.token);
          const now = asNumber(args.now);
          const ttlMs = asNumber(args.ttlMs);
          const key = `${namespace}:${threadId}`;
          const existing = store.locks.get(key);
          if (existing && existing.expiresAt > now) {
            return success({ acquired: false, expiresAt: null });
          }
          const expiresAt = now + ttlMs;
          store.locks.set(key, { token, expiresAt });
          return success({ acquired: true, expiresAt });
        }
        case "releaseLock": {
          const threadId = asString(args.threadId);
          const token = asString(args.token);
          const key = `${namespace}:${threadId}`;
          const existing = store.locks.get(key);
          if (existing && existing.token === token) {
            store.locks.delete(key);
          }
          return success(null);
        }
        case "extendLock": {
          const threadId = asString(args.threadId);
          const token = asString(args.token);
          const ttlMs = asNumber(args.ttlMs);
          const now = asNumber(args.now);
          const key = `${namespace}:${threadId}`;
          const existing = store.locks.get(key);
          if (!existing || existing.token !== token || existing.expiresAt <= now) {
            return success({ extended: false, expiresAt: null });
          }
          const expiresAt = now + ttlMs;
          store.locks.set(key, { token, expiresAt });
          return success({ extended: true, expiresAt });
        }
        case "setCache": {
          const key = asString(args.key);
          const value = asString(args.value);
          const ttlMs = args.ttlMs;
          const now = asNumber(args.now);
          const expiresAt =
            typeof ttlMs === "number" && Number.isFinite(ttlMs)
              ? now + ttlMs
              : null;
          store.cache.set(`${namespace}:${key}`, { value, expiresAt });
          return success(null);
        }
        case "deleteCache": {
          const key = asString(args.key);
          store.cache.delete(`${namespace}:${key}`);
          return success(null);
        }
        default:
          return new Response(
            JSON.stringify({
              status: "error",
              errorMessage: `Unknown mutation op: ${op}`,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
      }
    }
  );

  return {
    fetch: fetchMock as unknown as typeof fetch,
    store,
  };
}

function asNumber(value: unknown): number {
  if (typeof value !== "number") {
    throw new Error("Expected number");
  }
  return value;
}

function asString(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Expected string");
  }
  return value;
}

describe("ConvexStateAdapter", () => {
  const originalConvexUrl = process.env.CONVEX_URL;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (originalConvexUrl === undefined) {
      delete process.env.CONVEX_URL;
    } else {
      process.env.CONVEX_URL = originalConvexUrl;
    }
  });

  it("should export createConvexState function", () => {
    expect(typeof createConvexState).toBe("function");
  });

  it("should create an adapter instance", () => {
    const { fetch } = createMockConvexFetch();
    const adapter = createConvexState({
      url: "https://example.convex.cloud",
      logger: mockLogger,
      fetch,
    });
    expect(adapter).toBeInstanceOf(ConvexStateAdapter);
  });

  it("should use CONVEX_URL environment variable", () => {
    const { fetch } = createMockConvexFetch();
    process.env.CONVEX_URL = "https://env.convex.cloud";
    const adapter = createConvexState({
      logger: mockLogger,
      fetch,
    });
    expect(adapter).toBeInstanceOf(ConvexStateAdapter);
  });

  it("should require connect before operations", async () => {
    const { fetch } = createMockConvexFetch();
    const adapter = createConvexState({
      url: "https://example.convex.cloud",
      logger: mockLogger,
      fetch,
    });

    await expect(adapter.isSubscribed("thread-1")).rejects.toThrow(
      "ConvexStateAdapter is not connected"
    );
  });

  it("should manage subscriptions, locks, and cache", async () => {
    const { fetch } = createMockConvexFetch({
      expectedQueryPath: "chatState:queryState",
      expectedMutationPath: "chatState:mutateState",
    });
    const adapter = createConvexState({
      url: "https://example.convex.cloud",
      logger: mockLogger,
      fetch,
    });

    await adapter.connect();

    await adapter.subscribe("thread-1");
    expect(await adapter.isSubscribed("thread-1")).toBe(true);

    await adapter.unsubscribe("thread-1");
    expect(await adapter.isSubscribed("thread-1")).toBe(false);

    const lock = await adapter.acquireLock("thread-1", 5000);
    expect(lock).not.toBeNull();

    const secondLock = await adapter.acquireLock("thread-1", 5000);
    expect(secondLock).toBeNull();

    const extended = await adapter.extendLock(lock as NonNullable<typeof lock>, 5000);
    expect(extended).toBe(true);

    await adapter.releaseLock(lock as NonNullable<typeof lock>);
    const lockAfterRelease = await adapter.acquireLock("thread-1", 5000);
    expect(lockAfterRelease).not.toBeNull();

    await adapter.set("thread-state:thread-1", { count: 1 }, 5000);
    expect(await adapter.get<{ count: number }>("thread-state:thread-1")).toEqual({
      count: 1,
    });

    await adapter.delete("thread-state:thread-1");
    expect(await adapter.get("thread-state:thread-1")).toBeNull();
  });

  it("should expire cached values with ttl", async () => {
    const { fetch } = createMockConvexFetch();
    const adapter = createConvexState({
      url: "https://example.convex.cloud",
      logger: mockLogger,
      fetch,
    });

    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(1_000);

    await adapter.connect();
    await adapter.set("cache-key", { value: "test" }, 100);
    expect(await adapter.get("cache-key")).toEqual({ value: "test" });

    nowSpy.mockReturnValue(1_101);
    expect(await adapter.get("cache-key")).toBeNull();
    nowSpy.mockRestore();
  });

  it("should send convex authorization header", async () => {
    const { fetch } = createMockConvexFetch({
      requiredAuthHeader: "Convex my-secret-token",
    });
    const adapter = createConvexState({
      url: "https://example.convex.cloud",
      logger: mockLogger,
      fetch,
      authToken: "my-secret-token",
    });

    await adapter.connect();
  });
});
