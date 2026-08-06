import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PrismaAiControlRepository,
  type PrismaAiControlFaultInjector,
} from "../prismaRepository";
import { AiGenerationService } from "../service";
import {
  parseAiTestDatabaseUrl,
  verifyConnectedTestDatabase,
} from "./testDatabase";
import {
  cleanupIntegrationUser,
  createIntegrationTask,
  createIntegrationUser,
  integrationConfig,
  successfulProvider,
  waitFor,
} from "./testFixtures";

const rawTestDatabaseUrl = process.env.AI_TEST_DATABASE_URL;
const describeDatabase = rawTestDatabaseUrl ? describe : describe.skip;
const parsedTestDatabase = rawTestDatabaseUrl
  ? parseAiTestDatabaseUrl(rawTestDatabaseUrl)
  : null;

describeDatabase("PrismaAiControlRepository finalizer faults", () => {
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
    await Promise.all([clientA.$disconnect(), clientB.$disconnect()]);
  });

  it.each([
    ["FINALIZER_AFTER_RESPONSE_CREATE", "SUCCESS"],
    ["FINALIZER_AFTER_CAS", "FAILURE"],
  ] as const)(
    "rolls back every finalizer side effect after %s",
    async (faultPoint, providerMode) => {
      const user = await createIntegrationUser(clientA, runId, userIds, {
        credits: 1,
      });
      await createIntegrationTask(clientA, user.id);
      const provider =
        providerMode === "SUCCESS"
          ? successfulProvider()
          : failureProvider("PROVIDER_REJECTED");
      let injected = false;
      const inject: PrismaAiControlFaultInjector = async (point) => {
        if (!injected && point === faultPoint) {
          injected = true;
          throw new Error(`injected ${faultPoint}`);
        }
      };
      const service = new AiGenerationService(
        new PrismaAiControlRepository(clientA, clientB, inject),
        provider,
        integrationConfig,
      );

      await expect(
        service.generate(user.id, { hours: 8, idempotencyKey: randomUUID() }),
      ).rejects.toThrow(`injected ${faultPoint}`);
      const [invocation, storedUser, responses] = await Promise.all([
        clientA.aiInvocation.findFirstOrThrow({ where: { userId: user.id } }),
        clientA.user.findUniqueOrThrow({ where: { id: user.id } }),
        clientA.gptResponse.count({ where: { userId: user.id } }),
      ]);
      expect(invocation).toMatchObject({
        status: "RUNNING",
        creditStatus: "RESERVED",
        responseId: null,
        completedAt: null,
      });
      expect(storedUser.credits).toBe(0);
      expect(responses).toBe(0);
      expect(provider.dispatchCount).toBe(1);
    },
  );

  it("retries a transient finalizer database error without redispatching Provider", async () => {
    const user = await createIntegrationUser(clientA, runId, userIds, {
      credits: 1,
    });
    await createIntegrationTask(clientA, user.id);
    const provider = successfulProvider();
    let lockVisits = 0;
    const inject: PrismaAiControlFaultInjector = async (point) => {
      if (point === "FINALIZER_AFTER_LOCK") {
        lockVisits += 1;
        if (lockVisits === 1) {
          throw Object.assign(new Error("transient serialization failure"), {
            code: "P2034",
          });
        }
      }
    };
    const service = new AiGenerationService(
      new PrismaAiControlRepository(clientA, clientB, inject),
      provider,
      integrationConfig,
    );

    await expect(
      service.generate(user.id, { hours: 8, idempotencyKey: randomUUID() }),
    ).resolves.toMatchObject({ status: "SUCCEEDED" });
    expect(lockVisits).toBe(2);
    expect(provider.dispatchCount).toBe(1);
    await expect(
      clientA.gptResponse.count({ where: { userId: user.id } }),
    ).resolves.toBe(1);
  });

  it("lets a worker holding the finalizer lock make the reaper skip the row", async () => {
    const user = await createIntegrationUser(clientA, runId, userIds, {
      credits: 1,
    });
    await createIntegrationTask(clientA, user.id);
    const provider = successfulProvider();
    provider.hold();
    let releaseFinalizer!: () => void;
    let markFinalizerLocked!: () => void;
    const finalizerLocked = new Promise<void>((resolve) => {
      markFinalizerLocked = resolve;
    });
    const finalizerRelease = new Promise<void>((resolve) => {
      releaseFinalizer = resolve;
    });
    const inject: PrismaAiControlFaultInjector = async (point) => {
      if (point === "FINALIZER_AFTER_LOCK") {
        markFinalizerLocked();
        await finalizerRelease;
      }
    };
    const repositoryA = new PrismaAiControlRepository(clientA, clientB, inject);
    const repositoryB = new PrismaAiControlRepository(clientB, clientA);
    const service = new AiGenerationService(
      repositoryA,
      provider,
      integrationConfig,
    );
    const generation = service.generate(user.id, {
      hours: 8,
      idempotencyKey: randomUUID(),
    });
    await waitFor(() => provider.dispatchCount === 1);
    const invocation = await clientB.aiInvocation.findFirstOrThrow({
      where: { userId: user.id, status: "RUNNING" },
    });
    await clientB.aiInvocation.update({
      where: { id: invocation.id },
      data: {
        providerDispatchStartedAt: new Date(Date.now() - 180_000),
        leaseExpiresAt: new Date(Date.now() - 60_000),
      },
    });

    provider.release();
    await finalizerLocked;
    await expect(repositoryB.reapExpired()).resolves.toBe(0);
    releaseFinalizer();
    await expect(generation).resolves.toMatchObject({ status: "SUCCEEDED" });
    await expect(
      clientB.aiInvocation.findUniqueOrThrow({ where: { id: invocation.id } }),
    ).resolves.toMatchObject({
      status: "SUCCEEDED",
      creditStatus: "CONSUMED",
    });
    expect(provider.dispatchCount).toBe(1);
  });
});

function failureProvider(
  errorCode:
    | "PROVIDER_REJECTED"
    | "PROVIDER_OUTPUT_INVALID"
    | "PROVIDER_OUTCOME_UNKNOWN"
    | "LOCAL_DISPATCH_FAILED",
) {
  const provider = successfulProvider();
  return Object.assign(provider, {
    async generate() {
      provider.dispatchCount += 1;
      return {
        kind: "FAILURE" as const,
        errorCode,
        providerRequestId: "integration-failure",
        inputTokens: 10,
        outputTokens: 20,
        totalTokens: 30,
      };
    },
  });
}
