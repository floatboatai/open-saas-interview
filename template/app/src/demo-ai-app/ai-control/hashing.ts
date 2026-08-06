import { createHmac } from "node:crypto";
import { canonicalJson } from "./canonical";
import type { AiRuntimeConfig } from "./config";

export type ExecutionTask = {
  id: string;
  createdAt: Date;
  description: string;
  time: string;
};

export function canonicalizeExecutionTasks(
  tasks: readonly ExecutionTask[],
): ExecutionTask[] {
  return [...tasks].sort(
    (left, right) =>
      left.createdAt.getTime() - right.createdAt.getTime() ||
      left.id.localeCompare(right.id),
  );
}

export function buildIdempotencyPayloadHash(input: {
  operation: "generateGptResponse";
  hours: number;
  secret: Buffer;
}): string {
  return hmacHex(input.secret, {
    operation: input.operation,
    hours: input.hours,
  });
}

export function buildExecutionSnapshotHash(input: {
  hours: number;
  tasks: readonly ExecutionTask[];
  config: AiRuntimeConfig;
  secret: Buffer;
}): string {
  return hmacHex(input.secret, {
    operation: "generateGptResponse",
    hours: input.hours,
    tasks: canonicalizeExecutionTasks(input.tasks).map((task) => ({
      id: task.id,
      createdAt: task.createdAt,
      description: task.description,
      time: task.time,
    })),
    operationVersion: input.config.operationVersion,
    promptTemplateVersion: input.config.promptTemplateVersion,
    toolSchemaVersion: input.config.toolSchemaVersion,
    provider: input.config.provider,
    model: input.config.model,
    temperature: input.config.temperature,
    maxCompletionTokens: input.config.maxCompletionTokens,
    providerTimeoutMs: input.config.providerTimeoutMs,
    providerMaxRetries: input.config.providerMaxRetries,
  });
}

function hmacHex(secret: Buffer, value: unknown): string {
  return createHmac("sha256", secret)
    .update(canonicalJson(value), "utf8")
    .digest("hex");
}
