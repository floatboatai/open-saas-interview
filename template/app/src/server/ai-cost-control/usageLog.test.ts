import { GptResponse, PrismaClient, User } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
  completeAiUsageLog,
  failAiUsageLog,
  startAiUsageLog,
} from "./usageLog";

const prisma = new PrismaClient();

const createdUserIds: User["id"][] = [];

async function createUser(): Promise<User> {
  const user = await prisma.user.create({ data: { credits: 3 } });
  createdUserIds.push(user.id);
  return user;
}

function createGptResponse(userId: User["id"]): Promise<GptResponse> {
  return prisma.gptResponse.create({
    data: { user: { connect: { id: userId } }, content: '{"mainTasks":[]}' },
  });
}

function startFor(userId: User["id"], idempotencyKey: string | null) {
  return startAiUsageLog({
    userId,
    operation: "generateGptResponse",
    model: "gpt-3.5-turbo",
    idempotencyKey,
    prismaAiUsageLogDelegate: prisma.aiUsageLog,
  });
}

afterEach(async () => {
  await prisma.aiUsageLog.deleteMany({
    where: { userId: { in: createdUserIds } },
  });
  await prisma.gptResponse.deleteMany({
    where: { userId: { in: createdUserIds } },
  });
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  createdUserIds.length = 0;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("startAiUsageLog", () => {
  it("opens an in-progress log for a first-time key", async () => {
    const user = await createUser();

    const result = await startFor(user.id, randomUUID());

    expect(result.outcome).toBe("started");
  });

  it("always starts requests that carry no key", async () => {
    const user = await createUser();

    const first = await startFor(user.id, null);
    const second = await startFor(user.id, null);

    expect(first.outcome).toBe("started");
    expect(second.outcome).toBe("started");
  });

  it("reports a reused key as a duplicate instead of starting again", async () => {
    const user = await createUser();
    const idempotencyKey = randomUUID();

    await startFor(user.id, idempotencyKey);
    const replay = await startFor(user.id, idempotencyKey);

    expect(replay.outcome).toBe("duplicate");
  });

  /**
   * Two retries firing at once is the case a "check whether the key exists,
   * then insert" implementation gets wrong. The unique index is what decides
   * the winner here, not application code.
   */
  it("lets exactly one of many concurrent requests with the same key start", async () => {
    const user = await createUser();
    const idempotencyKey = randomUUID();

    const results = await Promise.all(
      Array.from({ length: 10 }, () => startFor(user.id, idempotencyKey)),
    );

    const started = results.filter(
      (result) => result.outcome === "started",
    ).length;

    expect(started).toBe(1);
  });
});

describe("completeAiUsageLog", () => {
  it("records usage and links the result for replay", async () => {
    const user = await createUser();
    const gptResponse = await createGptResponse(user.id);
    const result = await startFor(user.id, randomUUID());
    if (result.outcome !== "started") {
      throw new Error("expected the log to start");
    }

    await completeAiUsageLog({
      logId: result.log.id,
      gptResponseId: gptResponse.id,
      model: "gpt-3.5-turbo",
      creditsCharged: 1,
      promptTokens: 1_000,
      completionTokens: 2_000,
      durationMs: 1_234,
      prismaAiUsageLogDelegate: prisma.aiUsageLog,
    });

    const log = await prisma.aiUsageLog.findUniqueOrThrow({
      where: { id: result.log.id },
    });

    expect(log.status).toBe("Succeeded");
    expect(log.gptResponseId).toBe(gptResponse.id);
    expect(log.creditsCharged).toBe(1);
    // 1k prompt tokens at $0.50/1M plus 2k completion tokens at $1.50/1M.
    expect(log.estimatedCostUsd).toBeCloseTo(0.0035, 6);
    expect(log.durationMs).toBe(1_234);
  });

  it("replays the original result for a duplicate key", async () => {
    const user = await createUser();
    const gptResponse = await createGptResponse(user.id);
    const idempotencyKey = randomUUID();
    const first = await startFor(user.id, idempotencyKey);
    if (first.outcome !== "started") {
      throw new Error("expected the log to start");
    }

    await completeAiUsageLog({
      logId: first.log.id,
      gptResponseId: gptResponse.id,
      model: "gpt-3.5-turbo",
      creditsCharged: 1,
      promptTokens: 10,
      completionTokens: 20,
      durationMs: 5,
      prismaAiUsageLogDelegate: prisma.aiUsageLog,
    });

    const replay = await startFor(user.id, idempotencyKey);
    if (replay.outcome !== "duplicate") {
      throw new Error("expected a duplicate");
    }

    expect(replay.existingLog.gptResponse?.content).toBe(gptResponse.content);
  });
});

describe("failAiUsageLog", () => {
  it("keeps the log for auditing but frees the key for a retry", async () => {
    const user = await createUser();
    const idempotencyKey = randomUUID();
    const first = await startFor(user.id, idempotencyKey);
    if (first.outcome !== "started") {
      throw new Error("expected the log to start");
    }

    await failAiUsageLog({
      logId: first.log.id,
      errorMessage: "OpenAI request timed out",
      durationMs: 30_000,
      prismaAiUsageLogDelegate: prisma.aiUsageLog,
    });

    const failedLog = await prisma.aiUsageLog.findUniqueOrThrow({
      where: { id: first.log.id },
    });
    const retry = await startFor(user.id, idempotencyKey);

    expect(failedLog.status).toBe("Failed");
    expect(failedLog.idempotencyKey).toBeNull();
    expect(failedLog.errorMessage).toBe("OpenAI request timed out");
    expect(failedLog.creditsCharged).toBe(0);
    expect(retry.outcome).toBe("started");
  });

  it("lets several released keys coexist", async () => {
    const user = await createUser();

    for (let attempt = 0; attempt < 3; attempt++) {
      const started = await startFor(user.id, randomUUID());
      if (started.outcome !== "started") {
        throw new Error("expected the log to start");
      }
      await failAiUsageLog({
        logId: started.log.id,
        errorMessage: "boom",
        durationMs: 1,
        prismaAiUsageLogDelegate: prisma.aiUsageLog,
      });
    }

    const releasedLogs = await prisma.aiUsageLog.count({
      where: { userId: user.id, idempotencyKey: null },
    });

    expect(releasedLogs).toBe(3);
  });
});
