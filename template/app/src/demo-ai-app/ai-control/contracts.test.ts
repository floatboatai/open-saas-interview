import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildAiReadiness,
  buildConfigFingerprint,
  loadAiRuntimeConfig,
  parseRequestHashSecret,
  type AiRuntimeConfig,
} from "./config";
import {
  buildExecutionSnapshotHash,
  buildIdempotencyPayloadHash,
  canonicalizeExecutionTasks,
} from "./hashing";
import {
  decideExistingInvocation,
  shouldRetainIdempotencyKey,
} from "./idempotency";
import {
  assertExecutionInputWithinLimits,
  generateGptResponseInputSchema,
} from "./limits";

const secret = Buffer.alloc(32, 7).toString("base64");

const baseConfig: AiRuntimeConfig = {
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

describe("request hash secret", () => {
  it("requires strict Base64 encoding and at least 32 decoded bytes", () => {
    expect(parseRequestHashSecret(secret)).toHaveLength(32);
    expect(() => parseRequestHashSecret("not-base64***")).toThrow(/Base64/);
    expect(() =>
      parseRequestHashSecret(Buffer.alloc(31, 1).toString("base64")),
    ).toThrow(/32 bytes/);
  });
});

describe("canonical HMAC contracts", () => {
  it("keeps payload hash stable and changes it only for stable input", () => {
    const first = buildIdempotencyPayloadHash({
      operation: "generateGptResponse",
      hours: 8,
      secret: parseRequestHashSecret(secret),
    });
    const repeated = buildIdempotencyPayloadHash({
      hours: 8,
      operation: "generateGptResponse",
      secret: parseRequestHashSecret(secret),
    });
    const changed = buildIdempotencyPayloadHash({
      operation: "generateGptResponse",
      hours: 9,
      secret: parseRequestHashSecret(secret),
    });

    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(repeated).toBe(first);
    expect(changed).not.toBe(first);
  });

  it("sorts tasks before hashing the frozen execution snapshot", () => {
    const tasks = [
      {
        id: "b",
        createdAt: new Date("2026-01-01T00:00:01.000Z"),
        description: "second",
        time: "2",
      },
      {
        id: "a",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        description: "first",
        time: "1",
      },
    ];
    const canonical = canonicalizeExecutionTasks(tasks);

    expect(canonical.map((task) => task.id)).toEqual(["a", "b"]);
    expect(
      buildExecutionSnapshotHash({
        hours: 8,
        tasks,
        config: baseConfig,
        secret: parseRequestHashSecret(secret),
      }),
    ).toBe(
      buildExecutionSnapshotHash({
        hours: 8,
        tasks: [...tasks].reverse(),
        config: baseConfig,
        secret: parseRequestHashSecret(secret),
      }),
    );
  });
});

describe("config fingerprint readiness", () => {
  it("loads bounded defaults and fails closed when deployment secrets are absent", () => {
    const loaded = loadAiRuntimeConfig({});

    expect(loaded).toMatchObject({
      operationsEnabled: false,
      model: "gpt-3.5-turbo",
      providerMaxRetries: 0,
      maxCompletionTokens: 2_000,
    });
    expect(buildAiReadiness(loaded)).toMatchObject({
      ready: false,
      reason: "INVALID_CONFIG",
    });
  });

  it("excludes the deployment enabled flag but detects cost config drift", () => {
    const enabled = buildConfigFingerprint(baseConfig);
    const disabled = buildConfigFingerprint({
      ...baseConfig,
      operationsEnabled: false,
    });
    const changedModel = buildConfigFingerprint({
      ...baseConfig,
      model: "gpt-4.1-mini",
    });

    expect(enabled).toMatch(/^[0-9a-f]{64}$/);
    expect(disabled).toBe(enabled);
    expect(changedModel).not.toBe(enabled);
  });

  it("fails readiness when the expected fingerprint does not match", () => {
    const fingerprint = buildConfigFingerprint(baseConfig);
    expect(
      buildAiReadiness({
        ...baseConfig,
        expectedConfigFingerprint: fingerprint,
      }),
    ).toMatchObject({ ready: true, aiConfigFingerprint: fingerprint });
    expect(
      buildAiReadiness({
        ...baseConfig,
        expectedConfigFingerprint: createHash("sha256")
          .update("different")
          .digest("hex"),
      }),
    ).toMatchObject({ ready: false, reason: "CONFIG_FINGERPRINT_MISMATCH" });
  });

  it("keeps the runtime reaper contract aligned with the one-minute cron", () => {
    expect(() =>
      buildConfigFingerprint({ ...baseConfig, reaperIntervalMs: 30_000 }),
    ).toThrow("AI reaper interval must match the one-minute PgBoss cron");
  });
});

describe("input limits", () => {
  it("accepts only strict integer hours and UUID keys", () => {
    expect(
      generateGptResponseInputSchema.parse({
        hours: 8,
        idempotencyKey: "550e8400-e29b-41d4-a716-446655440000",
      }),
    ).toEqual({
      hours: 8,
      idempotencyKey: "550e8400-e29b-41d4-a716-446655440000",
    });
    expect(() =>
      generateGptResponseInputSchema.parse({
        hours: 8.5,
        idempotencyKey: "550e8400-e29b-41d4-a716-446655440000",
      }),
    ).toThrow();
    expect(() =>
      generateGptResponseInputSchema.parse({
        hours: 8,
        idempotencyKey: "550e8400-e29b-41d4-a716-446655440000",
        model: "gpt-4",
      }),
    ).toThrow();
  });

  it("enforces code-point, aggregate, task-count, and UTF-8 limits", () => {
    const valid = [
      {
        id: "a",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        description: "x".repeat(500),
        time: "1".repeat(32),
      },
    ];
    expect(() =>
      assertExecutionInputWithinLimits({
        hours: 8,
        tasks: valid,
        config: baseConfig,
      }),
    ).not.toThrow();
    expect(() =>
      assertExecutionInputWithinLimits({
        hours: 8,
        tasks: [{ ...valid[0], description: "😀".repeat(501) }],
        config: baseConfig,
      }),
    ).toThrow(/description/);
    expect(() =>
      assertExecutionInputWithinLimits({
        hours: 8,
        tasks: Array.from({ length: 11 }, (_, index) => ({
          ...valid[0],
          id: String(index),
        })),
        config: baseConfig,
      }),
    ).toThrow(/task count/);
  });
});

describe("idempotency decisions", () => {
  it("rejects a reused key with a different stable payload", () => {
    expect(
      decideExistingInvocation({
        existingStatus: "SUCCEEDED",
        storedPayloadHash: "a".repeat(64),
        incomingPayloadHash: "b".repeat(64),
      }),
    ).toEqual({ kind: "CONFLICT", code: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("maps each existing status without asking for a new dispatch", () => {
    expect(
      decideExistingInvocation({
        existingStatus: "RUNNING",
        storedPayloadHash: "a".repeat(64),
        incomingPayloadHash: "a".repeat(64),
      }),
    ).toEqual({ kind: "IN_PROGRESS" });
    expect(
      decideExistingInvocation({
        existingStatus: "OUTCOME_UNKNOWN",
        storedPayloadHash: "a".repeat(64),
        incomingPayloadHash: "a".repeat(64),
      }),
    ).toEqual({ kind: "TERMINAL", status: "OUTCOME_UNKNOWN" });
  });

  it("retains the key for all pre-invocation retryable outcomes", () => {
    expect(shouldRetainIdempotencyKey("AI_ADMISSION_BUSY")).toBe(true);
    expect(shouldRetainIdempotencyKey("AI_CREDIT_REQUIRED")).toBe(true);
    expect(shouldRetainIdempotencyKey("AI_INPUT_LIMIT_EXCEEDED")).toBe(true);
    expect(shouldRetainIdempotencyKey("SUCCEEDED")).toBe(false);
  });
});
