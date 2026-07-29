import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createCountingAsyncStub,
  createPgAiCallDatabase,
  createTestPool,
} from "../test/serverTestInfrastructure";
import { AiProviderError } from "./aiProvider";
import {
  AiScheduleServiceError,
  executeAiSchedule,
  type AiScheduleProvider,
} from "./aiScheduleService";

const pool = createTestPool();
const database = createPgAiCallDatabase(pool);
const createdUserIds = new Set<string>();

const tasks = [
  {
    id: "task-1",
    description: "Prepare interview",
    time: "2",
    isDone: false,
  },
];

const schedule = {
  tasks: [{ name: "Prepare interview", priority: "high" as const }],
  taskItems: [
    {
      description: "Read requirements",
      time: 1,
      taskName: "Prepare interview",
    },
    {
      description: "Implement controls",
      time: 1,
      taskName: "Prepare interview",
    },
    {
      description: "Run tests",
      time: 1,
      taskName: "Prepare interview",
    },
  ],
};

const providerResult = {
  schedule,
  content: JSON.stringify(schedule),
  metadata: {
    model: "gpt-4o-mini-2024-07-18",
    providerRequestId: "req_mock",
    promptTokens: 10,
    completionTokens: 5,
    totalTokens: 15,
    durationMs: 25,
  },
};

async function createUser(credits: number): Promise<string> {
  const userId = randomUUID();
  createdUserIds.add(userId);
  await pool.query(
    `INSERT INTO "User" ("id", "createdAt", "credits")
     VALUES ($1, CURRENT_TIMESTAMP, $2)`,
    [userId, credits],
  );
  return userId;
}

function requestFor(userId: string, idempotencyKey = randomUUID()) {
  return {
    userId,
    hours: 8,
    idempotencyKey,
    tasks,
  };
}

beforeAll(async () => {
  await pool.query('SELECT 1 FROM "AiCall" LIMIT 0');
});

afterEach(async () => {
  const userIds = [...createdUserIds];
  if (userIds.length === 0) {
    return;
  }
  await pool.query(`DELETE FROM "AiCall" WHERE "userId" = ANY($1::text[])`, [
    userIds,
  ]);
  await pool.query(
    `DELETE FROM "GptResponse" WHERE "userId" = ANY($1::text[])`,
    [userIds],
  );
  await pool.query(`DELETE FROM "User" WHERE "id" = ANY($1::text[])`, [
    userIds,
  ]);
  createdUserIds.clear();
});

afterAll(async () => {
  await pool.end();
});

describe("executeAiSchedule", () => {
  it("never calls the provider for a zero-credit user", async () => {
    const userId = await createUser(0);
    const provider = createCountingAsyncStub(async () => providerResult);

    await expect(
      executeAiSchedule(database, provider, requestFor(userId)),
    ).rejects.toMatchObject({
      name: "AiScheduleServiceError",
      statusCode: 402,
      code: "AI_QUOTA_EXHAUSTED",
    });
    expect(provider.calls).toBe(0);
  });

  it("persists success once and replays without another provider call", async () => {
    const userId = await createUser(1);
    const idempotencyKey = randomUUID();
    const provider = createCountingAsyncStub(async () => providerResult);

    const first = await executeAiSchedule(
      database,
      provider,
      requestFor(userId, idempotencyKey),
    );
    const replay = await executeAiSchedule(
      database,
      provider,
      requestFor(userId, idempotencyKey),
    );

    expect(first).toEqual({ schedule, replayed: false });
    expect(replay).toEqual({ schedule, replayed: true });
    expect(provider.calls).toBe(1);
  });

  it("allows at most one provider call for concurrent duplicate requests", async () => {
    const userId = await createUser(1);
    const request = requestFor(userId);
    let announceProviderEntry: (() => void) | undefined;
    let releaseProvider: (() => void) | undefined;
    const providerEntered = new Promise<void>((resolve) => {
      announceProviderEntry = resolve;
    });
    const providerRelease = new Promise<void>((resolve) => {
      releaseProvider = resolve;
    });
    const provider = createCountingAsyncStub(async () => {
      announceProviderEntry?.();
      await providerRelease;
      return providerResult;
    });

    const first = executeAiSchedule(database, provider, request);
    await providerEntered;
    const duplicates = await Promise.allSettled(
      Array.from({ length: 9 }, () =>
        executeAiSchedule(database, provider, request),
      ),
    );
    releaseProvider?.();
    await first;

    expect(provider.calls).toBe(1);
    expect(
      duplicates.filter(
        (result) =>
          result.status === "rejected" &&
          result.reason instanceof AiScheduleServiceError &&
          result.reason.code === "AI_IDEMPOTENCY_IN_PROGRESS",
      ),
    ).toHaveLength(9);
  });

  it("refunds a provider timeout and returns a sanitized 504", async () => {
    const userId = await createUser(1);
    const provider: AiScheduleProvider = {
      call: async () => {
        throw new AiProviderError("PROVIDER_TIMEOUT", {
          durationMs: 60_000,
        });
      },
    };

    await expect(
      executeAiSchedule(database, provider, requestFor(userId)),
    ).rejects.toMatchObject({
      name: "AiScheduleServiceError",
      statusCode: 504,
      code: "AI_PROVIDER_TIMEOUT",
      message: "AI request timed out",
    });
    const user = await pool.query<{ credits: number }>(
      `SELECT "credits" FROM "User" WHERE "id" = $1`,
      [userId],
    );
    expect(user.rows[0]?.credits).toBe(1);
  });

  it("hides internal provider failure classes behind a stable 503 code", async () => {
    const userId = await createUser(1);
    const provider: AiScheduleProvider = {
      call: async () => {
        throw new AiProviderError("PROVIDER_AUTH");
      },
    };

    await expect(
      executeAiSchedule(database, provider, requestFor(userId)),
    ).rejects.toMatchObject({
      name: "AiScheduleServiceError",
      statusCode: 503,
      code: "AI_PROVIDER_UNAVAILABLE",
      message: "AI provider is temporarily unavailable",
    });
  });
});
