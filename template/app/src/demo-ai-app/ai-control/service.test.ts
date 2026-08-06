import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { GeneratedSchedule } from "../schedule";
import { buildConfigFingerprint, type AiRuntimeConfig } from "./config";
import type { ExecutionTask } from "./hashing";
import { ControllableScheduleProvider } from "./provider";
import {
  AiControlError,
  AiGenerationService,
  type AiControlRepository,
  type AiInvocationRecord,
  type FinalizeCommand,
  type InvocationAdmissionCommand,
} from "./service";

const secret = Buffer.alloc(32, 7).toString("base64");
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
  requestHashKeyId: "test-key-v1",
  requestHashSecretBase64: secret,
  expectedConfigFingerprint: "",
  operationsEnabled: true,
};
config.expectedConfigFingerprint = buildConfigFingerprint(config);

const schedule: GeneratedSchedule = {
  tasks: [{ name: "Ship", priority: "high" }],
  taskItems: [],
};

class MemoryRepository implements AiControlRepository {
  credit = 1;
  attempts = 0;
  leaveRunningOnFinalize = false;
  private invocations = new Map<string, AiInvocationRecord>();
  private queue = Promise.resolve();
  lastLookup:
    | { attemptId?: string; idempotencyPayloadHash?: string }
    | undefined;
  tasks: ExecutionTask[] = [
    {
      id: "task-1",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      description: "Ship",
      time: "1",
    },
  ];

  async admitAttempt() {
    this.attempts += 1;
    return { kind: "ACCEPTED" as const, attemptId: randomUUID() };
  }

  async findInvocationByKey(input: {
    idempotencyKey: string;
    attemptId?: string;
    idempotencyPayloadHash?: string;
  }) {
    this.lastLookup = input;
    return this.invocations.get(input.idempotencyKey) ?? null;
  }

  async readExecutionSnapshot() {
    return this.tasks;
  }

  async admitInvocation(command: InvocationAdmissionCommand) {
    return this.serial(async () => {
      const existing = this.invocations.get(command.idempotencyKey);
      if (existing) return { kind: "EXISTING" as const, invocation: existing };
      if (this.credit < 1) {
        return {
          kind: "REJECTED" as const,
          code: "AI_CREDIT_REQUIRED" as const,
          retryAfterMs: null,
        };
      }
      this.credit -= 1;
      const invocation: AiInvocationRecord = {
        id: randomUUID(),
        idempotencyKey: command.idempotencyKey,
        idempotencyPayloadHash: command.idempotencyPayloadHash,
        status: "RUNNING",
        errorCode: null,
        responseId: null,
        result: null,
        leaseOwner: command.leaseOwner,
        leaseVersion: 1,
      };
      this.invocations.set(command.idempotencyKey, invocation);
      return { kind: "ACCEPTED" as const, invocation };
    });
  }

  async finalize(command: FinalizeCommand) {
    return this.serial(async () => {
      const invocation = [...this.invocations.values()].find(
        (candidate) => candidate.id === command.invocationId,
      );
      if (!invocation) throw new Error("missing invocation");
      if (invocation.status !== "RUNNING") return invocation;
      if (this.leaveRunningOnFinalize) return invocation;
      if (command.outcome.kind === "SUCCESS") {
        Object.assign(invocation, {
          status: "SUCCEEDED" as const,
          responseId: command.responseId,
          result: command.outcome.schedule,
        });
      } else {
        const unknown =
          command.outcome.errorCode === "PROVIDER_OUTCOME_UNKNOWN";
        Object.assign(invocation, {
          status: unknown ? "OUTCOME_UNKNOWN" : "FAILED",
          errorCode: command.outcome.errorCode,
        });
        this.credit += 1;
      }
      return invocation;
    });
  }

  private async serial<T>(work: () => Promise<T>): Promise<T> {
    const previous = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await work();
    } finally {
      release();
    }
  }
}

describe("AiGenerationService", () => {
  it("fails closed as operation-disabled before parsing an invalid secret", async () => {
    const repository = new MemoryRepository();
    const provider = successfulProvider();
    const service = new AiGenerationService(repository, provider, {
      ...config,
      operationsEnabled: false,
      requestHashSecretBase64: "",
    });

    await expect(
      service.generate("user-1", {
        hours: 8,
        idempotencyKey: "550e8400-e29b-41d4-a716-446655440000",
      }),
    ).rejects.toMatchObject({
      code: "AI_OPERATION_DISABLED",
      statusCode: 503,
    } satisfies Partial<AiControlError>);
    expect(repository.attempts).toBe(0);
    expect(provider.dispatchCount).toBe(0);
  });

  it("does not dispatch when atomic admission rejects missing credit", async () => {
    const repository = new MemoryRepository();
    repository.credit = 0;
    const provider = new ControllableScheduleProvider({
      kind: "SUCCESS",
      schedule,
      providerRequestId: null,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
    });
    const service = new AiGenerationService(repository, provider, config);

    await expect(
      service.generate("user-1", {
        hours: 8,
        idempotencyKey: "550e8400-e29b-41d4-a716-446655440000",
      }),
    ).rejects.toMatchObject({
      code: "AI_CREDIT_REQUIRED",
      statusCode: 402,
    } satisfies Partial<AiControlError>);
    expect(provider.dispatchCount).toBe(0);
    expect(repository.credit).toBe(0);
  });

  it("allows only one Provider dispatch for concurrent same-key requests", async () => {
    const repository = new MemoryRepository();
    const provider = new ControllableScheduleProvider({
      kind: "SUCCESS",
      schedule,
      providerRequestId: null,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
    });
    provider.hold();
    const service = new AiGenerationService(repository, provider, config);
    const input = {
      hours: 8,
      idempotencyKey: "550e8400-e29b-41d4-a716-446655440000",
    };

    const first = service.generate("user-1", input);
    await waitFor(() => provider.dispatchCount === 1);
    await expect(service.generate("user-1", input)).rejects.toMatchObject({
      code: "AI_REQUEST_IN_PROGRESS",
      statusCode: 409,
    });
    expect(provider.dispatchCount).toBe(1);

    provider.release();
    const success = await first;
    expect(success.status).toBe("SUCCEEDED");
    expect(repository.credit).toBe(0);

    const replay = await service.generate("user-1", input);
    expect(replay).toMatchObject({
      invocationId: success.invocationId,
      responseId: success.responseId,
      replayed: true,
      result: schedule,
    });
    expect(provider.dispatchCount).toBe(1);
    expect(repository.lastLookup).toMatchObject({
      attemptId: expect.any(String),
      idempotencyPayloadHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it("returns the stored unknown terminal and refunds without retrying Provider", async () => {
    const repository = new MemoryRepository();
    const provider = new ControllableScheduleProvider({
      kind: "FAILURE",
      errorCode: "PROVIDER_OUTCOME_UNKNOWN",
      providerRequestId: null,
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
    });
    const service = new AiGenerationService(repository, provider, config);
    const input = {
      hours: 8,
      idempotencyKey: "550e8400-e29b-41d4-a716-446655440000",
    };

    await expect(service.generate("user-1", input)).rejects.toMatchObject({
      code: "PROVIDER_OUTCOME_UNKNOWN",
      statusCode: 503,
    });
    await expect(service.generate("user-1", input)).rejects.toMatchObject({
      code: "PROVIDER_OUTCOME_UNKNOWN",
      statusCode: 503,
    });
    expect(provider.dispatchCount).toBe(1);
    expect(repository.credit).toBe(1);
  });

  it("returns a pollable in-progress error when DB-only finalization is exhausted", async () => {
    const repository = new MemoryRepository();
    repository.leaveRunningOnFinalize = true;
    const provider = successfulProvider();
    const service = new AiGenerationService(repository, provider, config);
    const input = {
      hours: 8,
      idempotencyKey: "550e8400-e29b-41d4-a716-446655440000",
    };

    await expect(service.generate("user-1", input)).rejects.toMatchObject({
      code: "AI_REQUEST_IN_PROGRESS",
      statusCode: 409,
      data: {
        invocationId: expect.any(String),
        retryAfterMs: 3_000,
      },
    });
    await expect(service.generate("user-1", input)).rejects.toMatchObject({
      code: "AI_REQUEST_IN_PROGRESS",
    });
    expect(provider.dispatchCount).toBe(1);
  });
});

function successfulProvider(): ControllableScheduleProvider {
  return new ControllableScheduleProvider({
    kind: "SUCCESS",
    schedule,
    providerRequestId: null,
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
  });
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let index = 0; index < 100; index += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("condition was not reached");
}
