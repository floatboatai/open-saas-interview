import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildConfigFingerprint, type AiRuntimeConfig } from "../config";
import { PrismaAiControlRepository } from "../prismaRepository";
import { ControllableScheduleProvider } from "../provider";
import { AiControlError, AiGenerationService } from "../service";
import {
  parseAiTestDatabaseUrl,
  verifyConnectedTestDatabase,
} from "./testDatabase";

const rawTestDatabaseUrl = process.env.AI_TEST_DATABASE_URL;
const describeDatabase = rawTestDatabaseUrl ? describe : describe.skip;
const parsedTestDatabase = rawTestDatabaseUrl
  ? parseAiTestDatabaseUrl(rawTestDatabaseUrl)
  : null;

describeDatabase("PrismaAiControlRepository PostgreSQL concurrency", () => {
  if (!parsedTestDatabase) return;
  const parsed = parsedTestDatabase;
  const clientA = new PrismaClient({
    datasources: { db: { url: parsed.url } },
  });
  const clientB = new PrismaClient({
    datasources: { db: { url: parsed.url } },
  });
  const runId = randomUUID();
  const userIds: string[] = [];

  beforeAll(async () => {
    const [identityA, identityB] = await Promise.all([
      verifyConnectedTestDatabase(clientA, parsed.databaseName),
      verifyConnectedTestDatabase(clientB, parsed.databaseName),
    ]);
    expect(identityA.backendPid).not.toBe(identityB.backendPid);
    console.info("AI integration database", {
      databaseName: identityA.databaseName,
      schemaName: identityA.schemaName,
      version: identityA.version,
    });
  });

  afterAll(async () => {
    for (const userId of userIds) {
      await cleanupUser(clientA, userId);
    }
    await Promise.all([clientA.$disconnect(), clientB.$disconnect()]);
  });

  it("enforces the database-level nonnegative credit constraint", async () => {
    const user = await createUser(clientA, runId, userIds, 1);

    await expect(
      clientA.user.update({
        where: { id: user.id },
        data: { credits: -1 },
      }),
    ).rejects.toBeDefined();
    await expect(
      clientA.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).resolves.toMatchObject({ credits: 1 });
  });

  it("dispatches Provider once for two independent sessions using the same key", async () => {
    const user = await createUser(clientA, runId, userIds, 1);
    await createTask(clientA, user.id);
    const provider = successfulBlockedProvider();
    const serviceA = new AiGenerationService(
      new PrismaAiControlRepository(clientA),
      provider,
      config,
    );
    const serviceB = new AiGenerationService(
      new PrismaAiControlRepository(clientB),
      provider,
      config,
    );
    const input = { hours: 8, idempotencyKey: randomUUID() };

    provider.hold();
    const first = serviceA.generate(user.id, input);
    await waitFor(() => provider.dispatchCount === 1);
    await expect(serviceB.generate(user.id, input)).rejects.toMatchObject({
      code: "AI_REQUEST_IN_PROGRESS",
      statusCode: 409,
    } satisfies Partial<AiControlError>);
    provider.release();
    await expect(first).resolves.toMatchObject({ status: "SUCCEEDED" });

    const [invocations, attempts, storedUser] = await Promise.all([
      clientA.aiInvocation.findMany({ where: { userId: user.id } }),
      clientA.aiInvocationAttempt.findMany({ where: { userId: user.id } }),
      clientA.user.findUniqueOrThrow({ where: { id: user.id } }),
    ]);
    expect(invocations).toHaveLength(1);
    expect(provider.dispatchCount).toBe(1);
    expect(storedUser.credits).toBe(0);
    expect(attempts).toHaveLength(2);
    expect(
      attempts.every((attempt) => attempt.invocationId === invocations[0]!.id),
    ).toBe(true);
    expect(attempts.every((attempt) => attempt.outcome !== "RECEIVED")).toBe(
      true,
    );
  });

  it("records same-key different-payload reuse without a second dispatch", async () => {
    const user = await createUser(clientA, runId, userIds, 2);
    await createTask(clientA, user.id);
    const provider = successfulBlockedProvider();
    const serviceA = new AiGenerationService(
      new PrismaAiControlRepository(clientA),
      provider,
      config,
    );
    const serviceB = new AiGenerationService(
      new PrismaAiControlRepository(clientB),
      provider,
      config,
    );
    const idempotencyKey = randomUUID();

    provider.hold();
    const first = serviceA.generate(user.id, { hours: 8, idempotencyKey });
    await waitFor(() => provider.dispatchCount === 1);
    await expect(
      serviceB.generate(user.id, { hours: 9, idempotencyKey }),
    ).rejects.toMatchObject({
      code: "IDEMPOTENCY_KEY_REUSED",
      statusCode: 409,
    } satisfies Partial<AiControlError>);
    provider.release();
    await first;

    const conflict = await clientA.aiInvocationAttempt.findFirstOrThrow({
      where: {
        userId: user.id,
        outcome: "REJECTED_IDEMPOTENCY_CONFLICT",
      },
    });
    expect(conflict.httpStatus).toBe(409);
    expect(provider.dispatchCount).toBe(1);
  });

  it("cannot overdraw one credit with two different keys", async () => {
    const user = await createUser(clientA, runId, userIds, 1);
    await createTask(clientA, user.id);
    const provider = successfulBlockedProvider();
    const testConfig = configWith({ maxInFlightPerUser: 2 });
    const serviceA = new AiGenerationService(
      new PrismaAiControlRepository(clientA),
      provider,
      testConfig,
    );
    const serviceB = new AiGenerationService(
      new PrismaAiControlRepository(clientB),
      provider,
      testConfig,
    );

    provider.hold();
    const first = serviceA.generate(user.id, {
      hours: 8,
      idempotencyKey: randomUUID(),
    });
    await waitFor(() => provider.dispatchCount === 1);
    await expect(
      serviceB.generate(user.id, {
        hours: 8,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({
      code: "AI_CREDIT_REQUIRED",
      statusCode: 402,
    } satisfies Partial<AiControlError>);
    provider.release();
    await first;

    await expectDatabaseCostFacts(clientA, user.id, provider, 1, 0);
  });

  it("reserves the dispatch quota in the same admission transaction", async () => {
    const user = await createUser(clientA, runId, userIds, 2);
    await createTask(clientA, user.id);
    const provider = successfulBlockedProvider();
    const testConfig = configWith({
      maxInFlightPerUser: 2,
      maxDispatchesPerMinutePerUser: 1,
    });
    const serviceA = new AiGenerationService(
      new PrismaAiControlRepository(clientA),
      provider,
      testConfig,
    );
    const serviceB = new AiGenerationService(
      new PrismaAiControlRepository(clientB),
      provider,
      testConfig,
    );

    provider.hold();
    const first = serviceA.generate(user.id, {
      hours: 8,
      idempotencyKey: randomUUID(),
    });
    await waitFor(() => provider.dispatchCount === 1);
    await expect(
      serviceB.generate(user.id, {
        hours: 8,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({
      code: "AI_DISPATCH_RATE_LIMITED",
      statusCode: 429,
    } satisfies Partial<AiControlError>);
    provider.release();
    await first;

    await expectDatabaseCostFacts(clientA, user.id, provider, 1, 1);
  });

  it("enforces global in-flight across different users and sessions", async () => {
    const firstUser = await createUser(clientA, runId, userIds, 1);
    const secondUser = await createUser(clientA, runId, userIds, 1);
    await Promise.all([
      createTask(clientA, firstUser.id),
      createTask(clientA, secondUser.id),
    ]);
    const provider = successfulBlockedProvider();
    const testConfig = configWith({ maxGlobalInFlight: 1 });
    const serviceA = new AiGenerationService(
      new PrismaAiControlRepository(clientA),
      provider,
      testConfig,
    );
    const serviceB = new AiGenerationService(
      new PrismaAiControlRepository(clientB),
      provider,
      testConfig,
    );

    provider.hold();
    const first = serviceA.generate(firstUser.id, {
      hours: 8,
      idempotencyKey: randomUUID(),
    });
    await waitFor(() => provider.dispatchCount === 1);
    await expect(
      serviceB.generate(secondUser.id, {
        hours: 8,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({
      code: "AI_CONCURRENCY_LIMITED",
      statusCode: 429,
    } satisfies Partial<AiControlError>);
    provider.release();
    await first;

    expect(provider.dispatchCount).toBe(1);
    await expect(
      clientA.aiInvocation.count({
        where: { userId: { in: [firstUser.id, secondUser.id] } },
      }),
    ).resolves.toBe(1);
  });

  it.each([4, 5])(
    "recovers transaction %i acknowledgement loss over the second client",
    async (throwAfterTransaction) => {
      const user = await createUser(clientA, runId, userIds, 1);
      await createTask(clientA, user.id);
      const provider = successfulBlockedProvider();
      const faultedPrimary = faultAfterCommittedTransaction(
        clientA,
        throwAfterTransaction,
      );
      const service = new AiGenerationService(
        new PrismaAiControlRepository(faultedPrimary, clientB),
        provider,
        config,
      );

      await expect(
        service.generate(user.id, {
          hours: 8,
          idempotencyKey: randomUUID(),
        }),
      ).resolves.toMatchObject({ status: "SUCCEEDED" });

      await expectDatabaseCostFacts(clientB, user.id, provider, 1, 0);
      await expect(
        clientB.gptResponse.count({ where: { userId: user.id } }),
      ).resolves.toBe(1);
    },
  );

  it("lets the reaper win safely without returning local Provider success", async () => {
    const user = await createUser(clientA, runId, userIds, 1);
    await createTask(clientA, user.id);
    const provider = successfulBlockedProvider();
    const repositoryA = new PrismaAiControlRepository(clientA, clientB);
    const repositoryB = new PrismaAiControlRepository(clientB, clientA);
    const service = new AiGenerationService(repositoryA, provider, config);

    provider.hold();
    const generation = service.generate(user.id, {
      hours: 8,
      idempotencyKey: randomUUID(),
    });
    await waitFor(() => provider.dispatchCount === 1);
    const invocation = await clientA.aiInvocation.findFirstOrThrow({
      where: { userId: user.id, status: "RUNNING" },
    });
    const expiredAt = new Date(Date.now() - 60_000);
    await clientA.aiInvocation.update({
      where: { id: invocation.id },
      data: {
        providerDispatchStartedAt: new Date(expiredAt.getTime() - 60_000),
        leaseExpiresAt: expiredAt,
      },
    });

    await expect(
      clientA.user.delete({ where: { id: user.id } }),
    ).rejects.toBeDefined();
    await expect(repositoryB.reapExpired()).resolves.toBe(1);
    provider.release();
    await expect(generation).rejects.toMatchObject({
      code: "PROVIDER_OUTCOME_UNKNOWN",
      statusCode: 503,
    } satisfies Partial<AiControlError>);

    await expect(
      clientA.aiInvocation.findUniqueOrThrow({ where: { id: invocation.id } }),
    ).resolves.toMatchObject({
      status: "OUTCOME_UNKNOWN",
      creditStatus: "REFUNDED",
      responseId: null,
    });
    await expect(
      clientA.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).resolves.toMatchObject({ credits: 1 });
    await expect(
      clientA.gptResponse.count({ where: { userId: user.id } }),
    ).resolves.toBe(0);
  });

  it("rejects controlled deletion while an invocation is RUNNING", async () => {
    const user = await createUser(clientA, runId, userIds, 1);
    await createTask(clientA, user.id);
    const provider = successfulBlockedProvider();
    const repository = new PrismaAiControlRepository(clientA, clientB);
    const service = new AiGenerationService(repository, provider, config);

    provider.hold();
    const generation = service.generate(user.id, {
      hours: 8,
      idempotencyKey: randomUUID(),
    });
    await waitFor(() => provider.dispatchCount === 1);

    await expect(repository.deleteUserControlled(user.id)).resolves.toEqual({
      kind: "REJECTED_RUNNING",
      runningInvocationCount: 1,
    });
    await expect(
      clientA.user.findUnique({ where: { id: user.id } }),
    ).resolves.not.toBeNull();

    provider.release();
    await generation;
  });

  it("atomically deletes terminal AI records before deleting User", async () => {
    const user = await createUser(clientA, runId, userIds, 1);
    await createTask(clientA, user.id);
    const repository = new PrismaAiControlRepository(clientA, clientB);
    const service = new AiGenerationService(
      repository,
      successfulBlockedProvider(),
      config,
    );

    await service.generate(user.id, {
      hours: 8,
      idempotencyKey: randomUUID(),
    });
    await Promise.all([
      clientA.task.deleteMany({ where: { userId: user.id } }),
      clientA.aiAttemptSuppressionBucket.create({
        data: {
          userId: user.id,
          operation: "generateGptResponse",
          windowStartedAt: new Date("2026-08-06T12:00:00.000Z"),
          firstSuppressedAt: new Date("2026-08-06T12:00:01.000Z"),
          lastSuppressedAt: new Date("2026-08-06T12:00:02.000Z"),
        },
      }),
    ]);

    await expect(repository.deleteUserControlled(user.id)).resolves.toEqual({
      kind: "DELETED",
    });
    const [users, invocations, attempts, buckets, responses] =
      await Promise.all([
        clientA.user.count({ where: { id: user.id } }),
        clientA.aiInvocation.count({ where: { userId: user.id } }),
        clientA.aiInvocationAttempt.count({ where: { userId: user.id } }),
        clientA.aiAttemptSuppressionBucket.count({
          where: { userId: user.id },
        }),
        clientA.gptResponse.count({ where: { userId: user.id } }),
      ]);
    expect({
      users,
      invocations,
      attempts,
      buckets,
      responses,
    }).toEqual({
      users: 0,
      invocations: 0,
      attempts: 0,
      buckets: 0,
      responses: 0,
    });
  });
});

const secret = Buffer.alloc(32, 9).toString("base64");
const config: AiRuntimeConfig = {
  operationVersion: 1,
  promptTemplateVersion: 1,
  toolSchemaVersion: 1,
  provider: "openai",
  model: "gpt-3.5-turbo",
  temperature: 1,
  maxCompletionTokens: 2_000,
  providerTimeoutMs: 45_000,
  providerMaxRetries: 0,
  maxTasks: 10,
  maxTaskDescriptionCharacters: 500,
  maxTaskTimeCharacters: 32,
  maxTotalTaskFieldCharacters: 5_320,
  maxCanonicalRequestUtf8Bytes: 16_384,
  maxAttemptsPerMinutePerUser: 30,
  maxDispatchesPerMinutePerUser: 3,
  maxDispatchesPerUtcDayPerUser: 20,
  maxInFlightPerUser: 1,
  maxGlobalInFlight: 10,
  leaseDurationMs: 120_000,
  reaperIntervalMs: 60_000,
  creditPolicyVersion: 1,
  requestHashKeyId: "integration-v1",
  requestHashSecretBase64: secret,
  expectedConfigFingerprint: "",
  operationsEnabled: true,
};
config.expectedConfigFingerprint = buildConfigFingerprint(config);

function configWith(overrides: Partial<AiRuntimeConfig>): AiRuntimeConfig {
  const next = { ...config, ...overrides, expectedConfigFingerprint: "" };
  next.expectedConfigFingerprint = buildConfigFingerprint(next);
  return next;
}

async function expectDatabaseCostFacts(
  db: PrismaClient,
  userId: string,
  provider: ControllableScheduleProvider,
  expectedInvocations: number,
  expectedCredits: number,
): Promise<void> {
  const [invocations, user, negativeCredits] = await Promise.all([
    db.aiInvocation.count({ where: { userId } }),
    db.user.findUniqueOrThrow({ where: { id: userId } }),
    db.user.count({ where: { id: userId, credits: { lt: 0 } } }),
  ]);
  expect(invocations).toBe(expectedInvocations);
  expect(provider.dispatchCount).toBe(expectedInvocations);
  expect(user.credits).toBe(expectedCredits);
  expect(negativeCredits).toBe(0);
}

function faultAfterCommittedTransaction(
  client: PrismaClient,
  throwAfterTransaction: number,
): PrismaClient {
  let transactionCount = 0;
  return new Proxy(client, {
    get(target, property) {
      if (property === "$transaction") {
        return async (...args: unknown[]) => {
          const transaction = target.$transaction.bind(target) as (
            ...transactionArgs: unknown[]
          ) => Promise<unknown>;
          const result = await transaction(...args);
          transactionCount += 1;
          if (transactionCount === throwAfterTransaction) {
            throw Object.assign(
              new Error("simulated COMMIT acknowledgement loss"),
              { code: "P1001" },
            );
          }
          return result;
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as PrismaClient;
}

function successfulBlockedProvider(): ControllableScheduleProvider {
  return new ControllableScheduleProvider({
    kind: "SUCCESS",
    schedule: {
      tasks: [{ name: "Ship", priority: "high" }],
      taskItems: [],
    },
    providerRequestId: "integration-request",
    inputTokens: 10,
    outputTokens: 20,
    totalTokens: 30,
  });
}

async function createUser(
  db: PrismaClient,
  runId: string,
  userIds: string[],
  credits: number,
) {
  const user = await db.user.create({
    data: {
      email: `${runId}-${userIds.length}@ai-control.test`,
      credits,
    },
  });
  userIds.push(user.id);
  return user;
}

async function createTask(db: PrismaClient, userId: string): Promise<void> {
  await db.task.create({
    data: { userId, description: "Ship the guarded path", time: "1" },
  });
}

async function cleanupUser(db: PrismaClient, userId: string): Promise<void> {
  await db.aiInvocationAttempt.deleteMany({ where: { userId } });
  await db.aiAttemptSuppressionBucket.deleteMany({ where: { userId } });
  const responses = await db.gptResponse.findMany({
    where: { userId },
    select: { id: true },
  });
  await db.aiInvocation.deleteMany({ where: { userId } });
  await db.gptResponse.deleteMany({
    where: { id: { in: responses.map((response) => response.id) } },
  });
  await db.task.deleteMany({ where: { userId } });
  await db.user.deleteMany({ where: { id: userId } });
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let index = 0; index < 200; index += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Provider dispatch did not start");
}
