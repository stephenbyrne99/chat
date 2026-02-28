import type { Lock, Logger, StateAdapter } from "chat";
import { ConsoleLogger } from "chat";

export interface ConvexStateAdapterOptions {
  /** Convex deployment URL (e.g., https://example.convex.cloud) */
  url: string;
  /** Key prefix / namespace for stored state (default: "chat-sdk") */
  keyPrefix?: string;
  /** Logger instance for error reporting */
  logger: Logger;
  /**
   * Optional Convex auth token (admin key or action token).
   * When provided, requests use the Authorization header.
   */
  authToken?: string;
  /** Convex query function path (default: "chatState:queryState") */
  queryPath?: string;
  /** Convex mutation function path (default: "chatState:mutateState") */
  mutationPath?: string;
  /**
   * Optional fetch override for testing/custom transport.
   * Defaults to global fetch.
   */
  fetch?: typeof fetch;
}

interface GetCacheResult {
  expiresAt: number | null;
  value: string | null;
}

interface AcquireLockResult {
  acquired: boolean;
  expiresAt: number | null;
}

interface ExtendLockResult {
  expiresAt: number | null;
  extended: boolean;
}

type ConvexEndpoint = "query" | "mutation";

/**
 * Convex state adapter for production use.
 *
 * Persists subscriptions, distributed locks, and cache entries in a user's
 * Convex deployment via HTTP API calls to `queryPath` and `mutationPath`.
 */
export class ConvexStateAdapter implements StateAdapter {
  private readonly authToken?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly keyPrefix: string;
  private readonly logger: Logger;
  private readonly mutationPath: string;
  private readonly queryPath: string;
  private readonly url: string;
  private connected = false;
  private connectPromise: Promise<void> | null = null;

  constructor(options: ConvexStateAdapterOptions) {
    this.url = normalizeConvexUrl(options.url);
    this.keyPrefix = options.keyPrefix || "chat-sdk";
    this.logger = options.logger;
    this.authToken = options.authToken;
    this.queryPath = options.queryPath || "chatState:queryState";
    this.mutationPath = options.mutationPath || "chatState:mutateState";

    if (options.fetch) {
      this.fetchImpl = options.fetch;
    } else if (typeof globalThis.fetch === "function") {
      this.fetchImpl = globalThis.fetch.bind(globalThis);
    } else {
      throw new Error(
        "Global fetch is not available. Provide options.fetch when creating ConvexStateAdapter."
      );
    }
  }

  async connect(): Promise<void> {
    if (this.connected) {
      return;
    }

    // Reuse existing connection attempt to avoid race conditions
    if (!this.connectPromise) {
      this.connectPromise = this.query<{ ok: boolean }>("healthcheck", {})
        .then(() => {
          this.connected = true;
        })
        .catch((error) => {
          this.connectPromise = null;
          throw error;
        });
    }

    await this.connectPromise;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.connectPromise = null;
  }

  async subscribe(threadId: string): Promise<void> {
    this.ensureConnected();
    await this.mutate("subscribe", { threadId });
  }

  async unsubscribe(threadId: string): Promise<void> {
    this.ensureConnected();
    await this.mutate("unsubscribe", { threadId });
  }

  async isSubscribed(threadId: string): Promise<boolean> {
    this.ensureConnected();
    return this.query<boolean>("isSubscribed", { threadId });
  }

  async acquireLock(threadId: string, ttlMs: number): Promise<Lock | null> {
    this.ensureConnected();

    const token = generateToken();
    const result = await this.mutate<AcquireLockResult>("acquireLock", {
      threadId,
      token,
      ttlMs,
      now: Date.now(),
    });

    if (!result.acquired || result.expiresAt === null) {
      return null;
    }

    return {
      threadId,
      token,
      expiresAt: result.expiresAt,
    };
  }

  async releaseLock(lock: Lock): Promise<void> {
    this.ensureConnected();

    await this.mutate("releaseLock", {
      threadId: lock.threadId,
      token: lock.token,
      now: Date.now(),
    });
  }

  async extendLock(lock: Lock, ttlMs: number): Promise<boolean> {
    this.ensureConnected();

    const result = await this.mutate<ExtendLockResult>("extendLock", {
      threadId: lock.threadId,
      token: lock.token,
      ttlMs,
      now: Date.now(),
    });

    return result.extended;
  }

  async get<T = unknown>(key: string): Promise<T | null> {
    this.ensureConnected();

    const result = await this.query<GetCacheResult>("getCache", {
      key,
      now: Date.now(),
    });

    if (result.value === null) {
      return null;
    }

    if (result.expiresAt !== null && result.expiresAt <= Date.now()) {
      return null;
    }

    try {
      return JSON.parse(result.value) as T;
    } catch {
      // If parsing fails, return as string
      return result.value as unknown as T;
    }
  }

  async set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void> {
    this.ensureConnected();

    const serialized = JSON.stringify(value);
    await this.mutate("setCache", {
      key,
      value: serialized,
      ttlMs: ttlMs ?? null,
      now: Date.now(),
    });
  }

  async delete(key: string): Promise<void> {
    this.ensureConnected();
    await this.mutate("deleteCache", { key });
  }

  private ensureConnected(): void {
    if (!this.connected) {
      throw new Error(
        "ConvexStateAdapter is not connected. Call connect() first."
      );
    }
  }

  private query<T>(op: string, args: Record<string, unknown>): Promise<T> {
    return this.request<T>("query", this.queryPath, {
      namespace: this.keyPrefix,
      op,
      ...args,
    });
  }

  private mutate<T = void>(
    op: string,
    args: Record<string, unknown>
  ): Promise<T> {
    return this.request<T>("mutation", this.mutationPath, {
      namespace: this.keyPrefix,
      op,
      ...args,
    });
  }

  private async request<T>(
    endpoint: ConvexEndpoint,
    path: string,
    args: Record<string, unknown>
  ): Promise<T> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.authToken) {
      headers.Authorization = formatAuthorizationHeader(this.authToken);
    }

    try {
      const response = await this.fetchImpl(`${this.url}/api/${endpoint}`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          path,
          args,
        }),
      });

      if (!response.ok) {
        const text = await response.text();
        throw new Error(
          `Convex ${endpoint} request failed with status ${response.status}: ${text}`
        );
      }

      const payload = (await response.json()) as unknown;
      return parseConvexResponse<T>(payload);
    } catch (error) {
      this.logger.error("Convex state request failed", {
        endpoint,
        path,
        error,
      });
      throw error;
    }
  }
}

function normalizeConvexUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

function parseConvexResponse<T>(payload: unknown): T {
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid Convex response: expected an object.");
  }

  const record = payload as Record<string, unknown>;

  if (record.status === "success" && "value" in record) {
    return record.value as T;
  }

  if (record.status === "error") {
    const message =
      typeof record.errorMessage === "string"
        ? record.errorMessage
        : "Unknown Convex error.";
    throw new Error(`Convex request failed: ${message}`);
  }

  // Compatibility with older/simple response wrappers that return { value }.
  if ("value" in record) {
    return record.value as T;
  }

  throw new Error("Invalid Convex response: missing result value.");
}

function formatAuthorizationHeader(token: string): string {
  const trimmed = token.trim();
  if (trimmed.startsWith("Convex ") || trimmed.startsWith("Bearer ")) {
    return trimmed;
  }
  return `Convex ${trimmed}`;
}

function generateToken(): string {
  return `convex_${Date.now()}_${Math.random().toString(36).substring(2, 15)}`;
}

export function createConvexState(
  options?: Partial<ConvexStateAdapterOptions>
): ConvexStateAdapter {
  const url = options?.url ?? process.env.CONVEX_URL;
  if (!url) {
    throw new Error(
      "Convex url is required. Set CONVEX_URL or provide it in options."
    );
  }

  const resolved: ConvexStateAdapterOptions = {
    url,
    keyPrefix: options?.keyPrefix,
    logger: options?.logger ?? new ConsoleLogger("info").child("convex"),
    authToken: options?.authToken ?? process.env.CONVEX_AUTH_TOKEN,
    queryPath: options?.queryPath,
    mutationPath: options?.mutationPath,
    fetch: options?.fetch,
  };

  return new ConvexStateAdapter(resolved);
}
