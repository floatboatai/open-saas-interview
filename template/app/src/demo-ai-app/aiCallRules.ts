import { createHash } from "node:crypto";
import * as z from "zod";

export const generateScheduleInputSchema = z.object({
  hours: z
    .number()
    .finite()
    .min(1)
    .max(24)
    .refine((hours) => Number.isInteger(hours * 2), {
      message: "Hours must use half-hour increments",
    }),
  idempotencyKey: z
    .string()
    .length(36)
    .uuid()
    .refine((key) => key === key.toLowerCase(), {
      message: "Idempotency key must be a canonical lowercase UUID",
    }),
});

export type GenerateScheduleInput = z.infer<typeof generateScheduleInputSchema>;

export type AiRequestTask = {
  id: string;
  description: string;
  time: string;
  isDone: boolean;
};

export type AiRequestIdentity = {
  hours: number;
  tasks: readonly AiRequestTask[];
};

export function parseGenerateScheduleInput(
  input: unknown,
): GenerateScheduleInput {
  return generateScheduleInputSchema.parse(input);
}

export function canonicalizeAiRequest(request: AiRequestIdentity): string {
  const tasks = [...request.tasks]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map(({ id, description, time, isDone }) => ({
      id,
      description,
      time,
      isDone,
    }));

  return JSON.stringify({
    hours: request.hours,
    tasks,
  });
}

export function hashAiRequest(request: AiRequestIdentity): string {
  return createHash("sha256")
    .update(canonicalizeAiRequest(request))
    .digest("hex");
}

export function isSubscribedForAi(status: string | null | undefined): boolean {
  return status === "active" || status === "cancel_at_period_end";
}

export function retryAfterSeconds(milliseconds: number): number {
  if (!Number.isFinite(milliseconds)) {
    throw new Error("Retry delay must be finite");
  }
  return Math.max(1, Math.ceil(milliseconds / 1_000));
}
