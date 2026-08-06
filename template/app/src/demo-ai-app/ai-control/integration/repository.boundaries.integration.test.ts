import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaAiControlRepository } from "../prismaRepository";
import { AiControlError, AiGenerationService } from "../service";
import {
  parseAiTestDatabaseUrl,
  verifyConnectedTestDatabase,
} from "./testDatabase";
import {
  cleanupIntegrationUser,
  configWith,
  createIntegrationTask,
  createIntegrationUser,
  integrationConfig,
  successfulProvider,
} from "./testFixtures";

const rawTestDatabaseUrl = process.env.AI_TEST_DATABASE_URL;
const describeDatabase = rawTestDatabaseUrl ? describe : describe.skip;
const parsedTestDatabase = rawTestDatabaseUrl
  ? parseAiTestDatabaseUrl(rawTestDatabaseUrl)
  : null;

describeDatabase("PrismaAiControlRepository PostgreSQL boundaries", () => {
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
  });

  afterAll(async () => {
    for (const userId of userIds) {
      await cleanupIntegrationUser(clientA, userId);
    }
    await clientA.$executeRawUnsafe(`RESET TIME ZONE`);
    await clientB.$executeRawUnsafe(`RESET TIME ZONE`);
    await Promise.all([clientA.$disconnect(), clientB.$disconnect()]);
  });

  it("bounds a 100-request replay flood with three attempts and per-minute UTC buckets", async () => {
    const user = await createIntegrationUser(clientA, runId, userIds, {
      credits: 1,
    });
    const repository = new PrismaAiControlRepository(clientA, clientB);
    const decisions: Array<
      Awaited<ReturnType<PrismaAiControlRepository["admitAttempt"]>>
    > = [];
    for (let index = 0; index < 100; index += 1) {
      decisions.push(
        await repository.admitAttempt({
          userId: user.id,
          operation: "generateGptResponse",
          hours: 8,
          idempotencyKey: randomUUID(),
          idempotencyPayloadHash: "a".repeat(64),
          idempotencyHashVersion: 1,
          requestHashKeyId: "integration-boundaries-v1",
          maxAttemptsPerMinutePerUser: 3,
        }),
      );
    }

    expect(
      decisions.filter((decision) => decision.kind === "ACCEPTED"),
    ).toHaveLength(3);
    expect(
      decisions.filter((decision) => decision.kind === "REJECTED"),
    ).toHaveLength(97);
    await expect(
      clientA.aiInvocationAttempt.count({ where: { userId: user.id } }),
    ).resolves.toBe(3);
    const buckets = await clientA.aiAttemptSuppressionBucket.findMany({
      where: { userId: user.id },
    });
    expect(buckets).not.toHaveLength(0);
    expect(
      buckets.reduce(
        (total, bucket) => total + bucket.suppressedAttemptCount,
        0,
      ),
    ).toBe(97);
    expect(buckets.length).toBeLessThanOrEqual(2);
    for (const bucket of buckets) {
      expect(bucket.windowStartedAt.getUTCSeconds()).toBe(0);
      expect(bucket.windowStartedAt.getUTCMilliseconds()).toBe(0);
    }
    await expect(
      clientA.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).resolves.toMatchObject({ credits: 1 });
    await expect(
      clientA.aiInvocation.count({ where: { userId: user.id } }),
    ).resolves.toBe(0);
  });

  it("uses the open 60-second boundary and derives retryAfter from the earliest row", async () => {
    const outside = await createIntegrationUser(clientA, runId, userIds, {
      credits: 1,
    });
    await insertAttemptAtDatabaseOffset(clientA, outside.id, -61);
    const repository = new PrismaAiControlRepository(clientB, clientA);
    await expect(
      repository.admitAttempt(attemptInput(outside.id, 1)),
    ).resolves.toMatchObject({ kind: "ACCEPTED" });

    const inside = await createIntegrationUser(clientA, runId, userIds, {
      credits: 1,
    });
    await insertAttemptAtDatabaseOffset(clientA, inside.id, -55);
    const limited = await repository.admitAttempt(attemptInput(inside.id, 1));
    expect(limited).toMatchObject({
      kind: "REJECTED",
      code: "AI_ATTEMPT_RATE_LIMITED",
    });
    expect(limited.kind === "REJECTED" && limited.retryAfterMs).toBeGreaterThan(
      3_000,
    );
    expect(
      limited.kind === "REJECTED" && limited.retryAfterMs,
    ).toBeLessThanOrEqual(5_500);
  });

  it("calculates minute dispatch retryAfter from the earliest dispatch", async () => {
    const user = await createIntegrationUser(clientA, runId, userIds, {
      credits: 2,
    });
    await createIntegrationTask(clientA, user.id);
    const provider = successfulProvider();
    const config = configWith({
      maxInFlightPerUser: 2,
      maxDispatchesPerMinutePerUser: 1,
    });
    const service = new AiGenerationService(
      new PrismaAiControlRepository(clientA, clientB),
      provider,
      config,
    );
    await service.generate(user.id, {
      hours: 8,
      idempotencyKey: randomUUID(),
    });
    await clientA.$executeRaw`
      UPDATE "AiInvocation"
      SET "providerDispatchStartedAt" = clock_timestamp() - interval '50 seconds'
      WHERE "userId" = ${user.id}
    `;

    await expect(
      service.generate(user.id, { hours: 8, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({
      code: "AI_DISPATCH_RATE_LIMITED",
      statusCode: 429,
      data: { retryAfterMs: expect.any(Number) },
    } satisfies Partial<AiControlError>);
    try {
      await service.generate(user.id, {
        hours: 8,
        idempotencyKey: randomUUID(),
      });
    } catch (error) {
      expect(error).toBeInstanceOf(AiControlError);
      const retryAfterMs = (error as AiControlError).data.retryAfterMs ?? 0;
      expect(retryAfterMs).toBeGreaterThan(7_000);
      expect(retryAfterMs).toBeLessThan(12_000);
    }
    expect(provider.dispatchCount).toBe(1);
  });

  it("uses the UTC day boundary independently of the database session timezone", async () => {
    const user = await createIntegrationUser(clientA, runId, userIds, {
      credits: 3,
    });
    await createIntegrationTask(clientA, user.id);
    const provider = successfulProvider();
    const config = configWith({
      maxDispatchesPerMinutePerUser: 10,
      maxDispatchesPerUtcDayPerUser: 1,
    });
    const serviceA = new AiGenerationService(
      new PrismaAiControlRepository(clientA, clientB),
      provider,
      config,
    );
    const serviceB = new AiGenerationService(
      new PrismaAiControlRepository(clientB, clientA),
      provider,
      config,
    );
    await serviceA.generate(user.id, {
      hours: 8,
      idempotencyKey: randomUUID(),
    });
    await clientA.$executeRaw`
      UPDATE "AiInvocation"
      SET "providerDispatchStartedAt" =
        date_trunc('day', clock_timestamp() AT TIME ZONE 'UTC')
        AT TIME ZONE 'UTC' - interval '1 millisecond'
      WHERE "userId" = ${user.id}
    `;
    await clientB.$executeRawUnsafe(`SET TIME ZONE 'Asia/Shanghai'`);

    await expect(
      serviceB.generate(user.id, { hours: 8, idempotencyKey: randomUUID() }),
    ).resolves.toMatchObject({ status: "SUCCEEDED" });
    await expect(
      serviceB.generate(user.id, { hours: 8, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({
      code: "AI_DISPATCH_RATE_LIMITED",
      statusCode: 429,
    } satisfies Partial<AiControlError>);
    expect(provider.dispatchCount).toBe(2);
  });

  it.each([
    ["active", 0, "NOT_REQUIRED", 0],
    ["cancel_at_period_end", 0, "NOT_REQUIRED", 0],
    ["past_due", 1, "CONSUMED", 0],
    ["deleted", 1, "CONSUMED", 0],
    [null, 1, "CONSUMED", 0],
  ] as const)(
    "applies the credit policy for subscription status %s",
    async (subscriptionStatus, startingCredits, creditStatus, finalCredits) => {
      const user = await createIntegrationUser(clientA, runId, userIds, {
        credits: startingCredits,
        subscriptionStatus,
      });
      await createIntegrationTask(clientA, user.id);
      const provider = successfulProvider();
      const service = new AiGenerationService(
        new PrismaAiControlRepository(clientA, clientB),
        provider,
        integrationConfig,
      );

      await expect(
        service.generate(user.id, { hours: 8, idempotencyKey: randomUUID() }),
      ).resolves.toMatchObject({ status: "SUCCEEDED" });
      await expect(
        clientA.user.findUniqueOrThrow({ where: { id: user.id } }),
      ).resolves.toMatchObject({ credits: finalCredits });
      await expect(
        clientA.aiInvocation.findFirstOrThrow({ where: { userId: user.id } }),
      ).resolves.toMatchObject({ creditStatus });
      expect(provider.dispatchCount).toBe(1);
    },
  );

  it("cleans only expired attempt data and skips a locked row", async () => {
    const user = await createIntegrationUser(clientA, runId, userIds, {
      credits: 1,
    });
    const lockedId = await insertAttemptAtDatabaseOffset(
      clientA,
      user.id,
      -31 * 86_400,
    );
    const unlockedId = await insertAttemptAtDatabaseOffset(
      clientA,
      user.id,
      -32 * 86_400,
    );
    const recentId = await insertAttemptAtDatabaseOffset(
      clientA,
      user.id,
      -29 * 86_400,
    );
    const oldBucketId = await insertSuppressionBucket(clientA, user.id, -31);
    const recentBucketId = await insertSuppressionBucket(clientA, user.id, -29);

    let releaseLock!: () => void;
    let markLocked!: () => void;
    const locked = new Promise<void>((resolve) => {
      markLocked = resolve;
    });
    const release = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const holder = clientA.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "AiInvocationAttempt"
        WHERE "id" = ${lockedId}
        FOR UPDATE
      `;
      markLocked();
      await release;
    });
    await locked;

    const repository = new PrismaAiControlRepository(clientB, clientA);
    await repository.cleanupAttempts(30, 1_000);
    await expect(
      clientB.aiInvocationAttempt.findUnique({ where: { id: unlockedId } }),
    ).resolves.toBeNull();
    await expect(
      clientB.aiInvocationAttempt.findUnique({ where: { id: lockedId } }),
    ).resolves.not.toBeNull();
    await expect(
      clientB.aiInvocationAttempt.findUnique({ where: { id: recentId } }),
    ).resolves.not.toBeNull();
    await expect(
      clientB.aiAttemptSuppressionBucket.findUnique({
        where: { id: oldBucketId },
      }),
    ).resolves.toBeNull();
    await expect(
      clientB.aiAttemptSuppressionBucket.findUnique({
        where: { id: recentBucketId },
      }),
    ).resolves.not.toBeNull();

    releaseLock();
    await holder;
    await repository.cleanupAttempts(30, 1_000);
    await expect(
      clientB.aiInvocationAttempt.findUnique({ where: { id: lockedId } }),
    ).resolves.toBeNull();
  });
});

function attemptInput(userId: string, maxAttemptsPerMinutePerUser: number) {
  return {
    userId,
    operation: "generateGptResponse" as const,
    hours: 8,
    idempotencyKey: randomUUID(),
    idempotencyPayloadHash: "b".repeat(64),
    idempotencyHashVersion: 1 as const,
    requestHashKeyId: "integration-boundaries-v1",
    maxAttemptsPerMinutePerUser,
  };
}

async function insertAttemptAtDatabaseOffset(
  db: PrismaClient,
  userId: string,
  offsetSeconds: number,
): Promise<string> {
  const id = randomUUID();
  await db.$executeRaw`
    INSERT INTO "AiInvocationAttempt" (
      "id", "userId", "operation", "idempotencyKey", "hours",
      "idempotencyPayloadHash", "idempotencyHashVersion", "requestHashKeyId",
      "outcome", "startedAt", "createdAt"
    ) VALUES (
      ${id}, ${userId}, 'generateGptResponse', ${randomUUID()}::uuid, 8,
      ${"c".repeat(64)}, 1, 'integration-boundaries-v1',
      'RECEIVED', clock_timestamp() + (${offsetSeconds} * interval '1 second'),
      clock_timestamp() + (${offsetSeconds} * interval '1 second')
    )
  `;
  return id;
}

async function insertSuppressionBucket(
  db: PrismaClient,
  userId: string,
  offsetDays: number,
): Promise<string> {
  const id = randomUUID();
  await db.$executeRaw`
    INSERT INTO "AiAttemptSuppressionBucket" (
      "id", "userId", "operation", "windowStartedAt",
      "suppressedAttemptCount", "firstSuppressedAt", "lastSuppressedAt",
      "createdAt", "updatedAt"
    ) VALUES (
      ${id}, ${userId}, 'generateGptResponse',
      date_trunc('minute', clock_timestamp() + (${offsetDays} * interval '1 day')),
      1, clock_timestamp(), clock_timestamp(),
      clock_timestamp() + (${offsetDays} * interval '1 day'), clock_timestamp()
    )
  `;
  return id;
}
