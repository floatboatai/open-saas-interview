import { Pool } from "pg";
import type {
  AiCallDatabase,
  AiCallSqlClient,
} from "../demo-ai-app/aiCallControl";

const LOCAL_TEST_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

export function requireLocalTestDatabaseUrl(rawUrl: string | undefined): URL {
  if (!rawUrl) {
    throw new Error("TEST_DATABASE_URL is required");
  }

  const url = new URL(rawUrl);
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new Error("TEST_DATABASE_URL must use PostgreSQL");
  }
  if (!LOCAL_TEST_HOSTS.has(url.hostname)) {
    throw new Error("TEST_DATABASE_URL must target a local host");
  }

  const databaseName = decodeURIComponent(url.pathname.slice(1));
  if (!databaseName || !/(?:^|_)test(?:_|$)/i.test(databaseName)) {
    throw new Error("TEST_DATABASE_URL must name an explicit test database");
  }

  return url;
}

export function createTestPool(rawUrl = process.env.TEST_DATABASE_URL): Pool {
  const databaseUrl = requireLocalTestDatabaseUrl(rawUrl);
  return new Pool({
    connectionString: databaseUrl.toString(),
    max: 10,
  });
}

export function createPgAiCallDatabase(pool: Pool): AiCallDatabase {
  return {
    transaction: async <T>(
      work: (client: AiCallSqlClient) => Promise<T>,
    ): Promise<T> => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await work({
          query: async (text, values = []) => client.query(text, [...values]),
          execute: async (text, values = []) => {
            const executed = await client.query(text, [...values]);
            return executed.rowCount ?? 0;
          },
        });
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

export type Barrier = {
  wait(): Promise<void>;
};

export function createBarrier(participants: number): Barrier {
  if (!Number.isInteger(participants) || participants < 1) {
    throw new Error("Barrier participants must be a positive integer");
  }

  let waiting = 0;
  let release: (() => void) | undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });

  return {
    async wait() {
      waiting += 1;
      if (waiting === participants) {
        release?.();
      }
      await released;
    },
  };
}

export type CountingAsyncStub<Args extends unknown[], Result> = {
  call(...args: Args): Promise<Result>;
  readonly calls: number;
  readonly active: number;
  readonly maxActive: number;
};

export function createCountingAsyncStub<Args extends unknown[], Result>(
  implementation: (...args: Args) => Promise<Result>,
): CountingAsyncStub<Args, Result> {
  let calls = 0;
  let active = 0;
  let maxActive = 0;

  return {
    get calls() {
      return calls;
    },
    get active() {
      return active;
    },
    get maxActive() {
      return maxActive;
    },
    async call(...args) {
      calls += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      try {
        return await implementation(...args);
      } finally {
        active -= 1;
      }
    },
  };
}
