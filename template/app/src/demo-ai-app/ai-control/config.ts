import { createHash, createHmac } from "node:crypto";
import { canonicalJson } from "./canonical";

export type AiRuntimeConfig = {
  operationVersion: number;
  promptTemplateVersion: number;
  toolSchemaVersion: number;
  provider: string;
  model: string;
  temperature: number;
  maxCompletionTokens: number;
  providerTimeoutMs: number;
  providerMaxRetries: number;
  maxTasks: number;
  maxTaskDescriptionCharacters: number;
  maxTaskTimeCharacters: number;
  maxTotalTaskFieldCharacters: number;
  maxCanonicalRequestUtf8Bytes: number;
  maxAttemptsPerMinutePerUser: number;
  maxDispatchesPerMinutePerUser: number;
  maxDispatchesPerUtcDayPerUser: number;
  maxInFlightPerUser: number;
  maxGlobalInFlight: number;
  leaseDurationMs: number;
  reaperIntervalMs: number;
  creditPolicyVersion: number;
  requestHashKeyId: string;
  requestHashSecretBase64: string;
  expectedConfigFingerprint: string;
  operationsEnabled: boolean;
};

export type AiReadiness = {
  ready: boolean;
  reason: "READY" | "CONFIG_FINGERPRINT_MISMATCH" | "INVALID_CONFIG";
  aiConfigFingerprint: string | null;
  requestHashKeyId: string;
  aiOperationsEnabled: boolean;
};

const STRICT_BASE64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function loadAiRuntimeConfig(
  source: Record<string, string | undefined>,
): AiRuntimeConfig {
  return {
    operationVersion: integerEnv(source, "AI_OPERATION_VERSION", 1),
    promptTemplateVersion: integerEnv(source, "AI_PROMPT_TEMPLATE_VERSION", 1),
    toolSchemaVersion: integerEnv(source, "AI_TOOL_SCHEMA_VERSION", 1),
    provider: source.AI_PROVIDER ?? "openai",
    model: source.AI_MODEL ?? "gpt-3.5-turbo",
    temperature: numberEnv(source, "AI_TEMPERATURE", 1),
    maxCompletionTokens: integerEnv(source, "AI_MAX_COMPLETION_TOKENS", 2_000),
    providerTimeoutMs: integerEnv(source, "AI_PROVIDER_TIMEOUT_MS", 45_000),
    providerMaxRetries: integerEnv(source, "AI_PROVIDER_MAX_RETRIES", 0),
    maxTasks: integerEnv(source, "AI_MAX_TASKS", 10),
    maxTaskDescriptionCharacters: integerEnv(
      source,
      "AI_MAX_TASK_DESCRIPTION_CHARACTERS",
      500,
    ),
    maxTaskTimeCharacters: integerEnv(
      source,
      "AI_MAX_TASK_TIME_CHARACTERS",
      32,
    ),
    maxTotalTaskFieldCharacters: integerEnv(
      source,
      "AI_MAX_TOTAL_TASK_FIELD_CHARACTERS",
      5_320,
    ),
    maxCanonicalRequestUtf8Bytes: integerEnv(
      source,
      "AI_MAX_CANONICAL_REQUEST_UTF8_BYTES",
      16_384,
    ),
    maxAttemptsPerMinutePerUser: integerEnv(
      source,
      "AI_MAX_ATTEMPTS_PER_MINUTE_PER_USER",
      30,
    ),
    maxDispatchesPerMinutePerUser: integerEnv(
      source,
      "AI_MAX_DISPATCHES_PER_MINUTE_PER_USER",
      3,
    ),
    maxDispatchesPerUtcDayPerUser: integerEnv(
      source,
      "AI_MAX_DISPATCHES_PER_UTC_DAY_PER_USER",
      20,
    ),
    maxInFlightPerUser: integerEnv(source, "AI_MAX_IN_FLIGHT_PER_USER", 1),
    maxGlobalInFlight: integerEnv(source, "AI_MAX_GLOBAL_IN_FLIGHT", 10),
    leaseDurationMs: integerEnv(source, "AI_LEASE_DURATION_MS", 120_000),
    reaperIntervalMs: integerEnv(source, "AI_REAPER_INTERVAL_MS", 60_000),
    creditPolicyVersion: integerEnv(source, "AI_CREDIT_POLICY_VERSION", 1),
    requestHashKeyId: source.AI_REQUEST_HASH_KEY_ID ?? "",
    requestHashSecretBase64: source.AI_REQUEST_HASH_SECRET ?? "",
    expectedConfigFingerprint: source.AI_EXPECTED_CONFIG_FINGERPRINT ?? "",
    operationsEnabled: booleanEnv(source, "AI_OPERATIONS_ENABLED", false),
  };
}

export function parseRequestHashSecret(encoded: string): Buffer {
  if (
    encoded.length === 0 ||
    encoded.length % 4 !== 0 ||
    !STRICT_BASE64_PATTERN.test(encoded)
  ) {
    throw new Error("AI_REQUEST_HASH_SECRET must be strict Base64");
  }

  const decoded = Buffer.from(encoded, "base64");
  if (decoded.toString("base64") !== encoded) {
    throw new Error("AI_REQUEST_HASH_SECRET must use canonical Base64");
  }
  if (decoded.byteLength < 32) {
    throw new Error("AI_REQUEST_HASH_SECRET must decode to at least 32 bytes");
  }
  return decoded;
}

export function buildConfigFingerprint(config: AiRuntimeConfig): string {
  assertConfigShape(config);
  const secret = parseRequestHashSecret(config.requestHashSecretBase64);
  const secretProof = createHmac("sha256", secret)
    .update("ai-config-secret-proof-v1", "utf8")
    .digest("hex");

  const tuple = {
    operationVersion: config.operationVersion,
    promptTemplateVersion: config.promptTemplateVersion,
    toolSchemaVersion: config.toolSchemaVersion,
    provider: config.provider,
    model: config.model,
    temperature: config.temperature,
    maxCompletionTokens: config.maxCompletionTokens,
    providerTimeoutMs: config.providerTimeoutMs,
    providerMaxRetries: config.providerMaxRetries,
    maxTasks: config.maxTasks,
    maxTaskDescriptionCharacters: config.maxTaskDescriptionCharacters,
    maxTaskTimeCharacters: config.maxTaskTimeCharacters,
    maxTotalTaskFieldCharacters: config.maxTotalTaskFieldCharacters,
    maxCanonicalRequestUtf8Bytes: config.maxCanonicalRequestUtf8Bytes,
    maxAttemptsPerMinutePerUser: config.maxAttemptsPerMinutePerUser,
    maxDispatchesPerMinutePerUser: config.maxDispatchesPerMinutePerUser,
    maxDispatchesPerUtcDayPerUser: config.maxDispatchesPerUtcDayPerUser,
    maxInFlightPerUser: config.maxInFlightPerUser,
    maxGlobalInFlight: config.maxGlobalInFlight,
    leaseDurationMs: config.leaseDurationMs,
    reaperIntervalMs: config.reaperIntervalMs,
    creditPolicyVersion: config.creditPolicyVersion,
    requestHashKeyId: config.requestHashKeyId,
    secretProof,
  };

  return createHash("sha256").update(canonicalJson(tuple)).digest("hex");
}

export function buildAiReadiness(config: AiRuntimeConfig): AiReadiness {
  try {
    const fingerprint = buildConfigFingerprint(config);
    const ready = fingerprint === config.expectedConfigFingerprint;
    return {
      ready,
      reason: ready ? "READY" : "CONFIG_FINGERPRINT_MISMATCH",
      aiConfigFingerprint: fingerprint,
      requestHashKeyId: config.requestHashKeyId,
      aiOperationsEnabled: config.operationsEnabled,
    };
  } catch {
    return {
      ready: false,
      reason: "INVALID_CONFIG",
      aiConfigFingerprint: null,
      requestHashKeyId: config.requestHashKeyId,
      aiOperationsEnabled: config.operationsEnabled,
    };
  }
}

function assertConfigShape(config: AiRuntimeConfig): void {
  if (!config.requestHashKeyId.trim()) {
    throw new Error("AI_REQUEST_HASH_KEY_ID is required");
  }
  if (config.providerMaxRetries !== 0) {
    throw new Error("Provider retries must be disabled");
  }
  if (config.maxGlobalInFlight < config.maxInFlightPerUser) {
    throw new Error("Global in-flight must be at least per-user in-flight");
  }
  if (config.leaseDurationMs <= config.providerTimeoutMs) {
    throw new Error("Lease duration must exceed Provider timeout");
  }
  if (config.reaperIntervalMs !== 60_000) {
    throw new Error("AI reaper interval must match the one-minute PgBoss cron");
  }

  const positiveIntegers = [
    config.operationVersion,
    config.promptTemplateVersion,
    config.toolSchemaVersion,
    config.maxCompletionTokens,
    config.providerTimeoutMs,
    config.maxTasks,
    config.maxTaskDescriptionCharacters,
    config.maxTaskTimeCharacters,
    config.maxTotalTaskFieldCharacters,
    config.maxCanonicalRequestUtf8Bytes,
    config.maxAttemptsPerMinutePerUser,
    config.maxDispatchesPerMinutePerUser,
    config.maxDispatchesPerUtcDayPerUser,
    config.maxInFlightPerUser,
    config.maxGlobalInFlight,
    config.leaseDurationMs,
    config.reaperIntervalMs,
    config.creditPolicyVersion,
  ];
  if (
    positiveIntegers.some((value) => !Number.isInteger(value) || value <= 0)
  ) {
    throw new Error("AI numeric configuration must use positive integers");
  }
}

function integerEnv(
  source: Record<string, string | undefined>,
  name: string,
  fallback: number,
): number {
  const raw = source[name];
  if (raw === undefined) return fallback;
  if (!/^-?\d+$/.test(raw)) {
    throw new Error(`${name} must be an integer`);
  }
  return Number(raw);
}

function numberEnv(
  source: Record<string, string | undefined>,
  name: string,
  fallback: number,
): number {
  const raw = source[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be a finite number`);
  }
  return value;
}

function booleanEnv(
  source: Record<string, string | undefined>,
  name: string,
  fallback: boolean,
): boolean {
  const raw = source[name];
  if (raw === undefined) return fallback;
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new Error(`${name} must be true or false`);
}
