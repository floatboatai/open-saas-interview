import * as z from "zod";
import { canonicalJson } from "./canonical";
import type { AiRuntimeConfig } from "./config";
import type { ExecutionTask } from "./hashing";

export const generateGptResponseInputSchema = z
  .object({
    hours: z.number().int().min(1).max(24),
    idempotencyKey: z.string().uuid(),
  })
  .strict();

export class AiInputLimitError extends Error {
  readonly code = "AI_INPUT_LIMIT_EXCEEDED";

  constructor(message: string) {
    super(message);
    this.name = "AiInputLimitError";
  }
}

export function assertExecutionInputWithinLimits(input: {
  hours: number;
  tasks: readonly ExecutionTask[];
  config: AiRuntimeConfig;
}): void {
  if (!Number.isInteger(input.hours) || input.hours < 1 || input.hours > 24) {
    throw new AiInputLimitError("hours must be an integer from 1 to 24");
  }
  if (input.tasks.length < 1 || input.tasks.length > input.config.maxTasks) {
    throw new AiInputLimitError(
      `task count must be between 1 and ${input.config.maxTasks}`,
    );
  }

  let totalCharacters = 0;
  for (const task of input.tasks) {
    const descriptionCharacters = codePointLength(task.description);
    const timeCharacters = codePointLength(task.time);
    if (descriptionCharacters > input.config.maxTaskDescriptionCharacters) {
      throw new AiInputLimitError("task description exceeds character limit");
    }
    if (timeCharacters > input.config.maxTaskTimeCharacters) {
      throw new AiInputLimitError("task time exceeds character limit");
    }
    totalCharacters += descriptionCharacters + timeCharacters;
  }

  if (totalCharacters > input.config.maxTotalTaskFieldCharacters) {
    throw new AiInputLimitError("task fields exceed aggregate character limit");
  }

  const canonicalRequest = canonicalJson({
    operation: "generateGptResponse",
    hours: input.hours,
    tasks: input.tasks,
  });
  if (
    Buffer.byteLength(canonicalRequest, "utf8") >
    input.config.maxCanonicalRequestUtf8Bytes
  ) {
    throw new AiInputLimitError("canonical request exceeds UTF-8 byte limit");
  }
}

export function codePointLength(value: string): number {
  return Array.from(value).length;
}
