import { createHash } from "node:crypto";
import type { Task } from "wasp/entities";

export type ScheduleTaskSnapshot = {
  id: string;
  description: string;
  time: string;
  isDone: boolean;
};

export type GenerateScheduleRequest = {
  hours: number;
  tasks: ScheduleTaskSnapshot[];
};

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function snapshotScheduleRequest(
  tasks: Task[],
  hours: number,
): GenerateScheduleRequest {
  return {
    hours,
    tasks: tasks
      .map(({ id, description, time, isDone }) => ({
        id,
        description,
        time,
        isDone,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
  };
}

export function hashScheduleRequest(request: GenerateScheduleRequest): string {
  return createHash("sha256").update(stableJson(request)).digest("hex");
}
