import * as z from "zod";

export type TaskPriority = z.infer<typeof taskPrioritySchema>;
export const taskPrioritySchema = z.enum(["low", "medium", "high"]);

export type Task = z.infer<typeof taskSchema>;
export const taskSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe("Exact name of the main task provided by the user"),
  priority: taskPrioritySchema.describe("task priority"),
});

export type TaskItem = z.infer<typeof taskItemSchema>;
export const taskItemSchema = z.object({
  description: z
    .string()
    .trim()
    .min(1)
    .max(1_000)
    .describe(
      'detailed breakdown and description of sub-task related to main task. e.g., "Prepare your learning session by first reading through the documentation"',
    ),
  time: z
    .number()
    .positive()
    .max(24)
    .describe("time allocated for a given subtask in hours, e.g. 0.5"),
  taskName: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe("exact name of the main task related to this subtask"),
});

export type GeneratedSchedule = z.infer<typeof generatedScheduleSchema>;
export const generatedScheduleSchema = z.object({
  tasks: taskSchema
    .array()
    .min(1)
    .max(25)
    .describe("Name of main tasks provided by user, ordered by priority"),
  taskItems: taskItemSchema
    .array()
    .min(3)
    .max(250)
    .describe(
      "Detailed breakdown and description of sub-tasks related to main tasks",
    ),
});

export function validateScheduleAgainstRequest(
  schedule: GeneratedSchedule,
  requestedTasks: Array<{ description: string }>,
  availableHours: number,
): boolean {
  const expectedNames = requestedTasks
    .map(({ description }) => normalizeTaskName(description))
    .sort();
  const actualNames = schedule.tasks
    .map(({ name }) => normalizeTaskName(name))
    .sort();
  if (
    expectedNames.length !== actualNames.length ||
    expectedNames.some((name, index) => name !== actualNames[index])
  ) {
    return false;
  }

  const subtaskCounts = new Map(actualNames.map((name) => [name, 0]));
  let allocatedHours = 0;
  for (const item of schedule.taskItems) {
    const taskName = normalizeTaskName(item.taskName);
    const currentCount = subtaskCounts.get(taskName);
    if (currentCount === undefined) return false;
    subtaskCounts.set(taskName, currentCount + 1);
    allocatedHours += item.time;
  }

  return (
    [...subtaskCounts.values()].every((count) => count >= 3) &&
    allocatedHours <= availableHours + 0.001
  );
}

function normalizeTaskName(value: string): string {
  return value.trim().toLocaleLowerCase("en-US");
}
