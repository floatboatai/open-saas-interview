import type { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { buildConfigFingerprint, type AiRuntimeConfig } from "../config";
import { ControllableScheduleProvider } from "../provider";

const secret = Buffer.alloc(32, 19).toString("base64");

export const integrationConfig: AiRuntimeConfig = {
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
  requestHashKeyId: "integration-boundaries-v1",
  requestHashSecretBase64: secret,
  expectedConfigFingerprint: "",
  operationsEnabled: true,
};
integrationConfig.expectedConfigFingerprint =
  buildConfigFingerprint(integrationConfig);

export function configWith(
  overrides: Partial<AiRuntimeConfig>,
): AiRuntimeConfig {
  const config = {
    ...integrationConfig,
    ...overrides,
    expectedConfigFingerprint: "",
  };
  config.expectedConfigFingerprint = buildConfigFingerprint(config);
  return config;
}

export async function createIntegrationUser(
  db: PrismaClient,
  runId: string,
  userIds: string[],
  input: { credits: number; subscriptionStatus?: string | null },
) {
  const user = await db.user.create({
    data: {
      email: `${runId}-${userIds.length}-${randomUUID()}@ai-control.test`,
      credits: input.credits,
      subscriptionStatus: input.subscriptionStatus,
    },
  });
  userIds.push(user.id);
  return user;
}

export async function createIntegrationTask(
  db: PrismaClient,
  userId: string,
): Promise<void> {
  await db.task.create({
    data: { userId, description: "Exercise database boundaries", time: "1" },
  });
}

export function successfulProvider(): ControllableScheduleProvider {
  return new ControllableScheduleProvider({
    kind: "SUCCESS",
    schedule: {
      tasks: [{ name: "Exercise boundaries", priority: "high" }],
      taskItems: [],
    },
    providerRequestId: "integration-boundary-request",
    inputTokens: 10,
    outputTokens: 20,
    totalTokens: 30,
  });
}

export async function cleanupIntegrationUser(
  db: PrismaClient,
  userId: string,
): Promise<void> {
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

export async function waitFor(
  predicate: () => boolean,
  message = "condition was not reached",
): Promise<void> {
  for (let index = 0; index < 400; index += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(message);
}
