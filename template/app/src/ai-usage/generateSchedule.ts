import OpenAI from "openai";
import { env, HttpError } from "wasp/server";
import type { Task } from "wasp/entities";
import * as z from "zod";
import {
  generatedScheduleSchema,
  type GeneratedSchedule,
} from "../demo-ai-app/schedule";

const openaiBaseUrl = process.env.OPENAI_BASE_URL;
const useMockSchedule = process.env.AI_MOCK_SCHEDULE === "true";

const openAi = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  ...(openaiBaseUrl ? { baseURL: openaiBaseUrl } : {}),
});

function mockSchedule(
  tasks: Pick<Task, "description" | "time">[],
  hours: number,
): GeneratedSchedule {
  const mainTasks = tasks.length
    ? tasks
    : [{ description: "Plan your day", time: String(hours) }];
  const slice = Math.max(0.25, hours / (mainTasks.length * 3));
  return generatedScheduleSchema.parse({
    tasks: mainTasks.map((task, index) => ({
      name: task.description,
      priority: (["high", "medium", "low"] as const)[index % 3],
    })),
    taskItems: mainTasks.flatMap((task) =>
      [1, 2, 3].map((step) => ({
        description: `${task.description} — step ${step}`,
        time: slice,
        taskName: task.description,
      })),
    ),
  });
}

export async function generateScheduleWithGpt(
  tasks: Pick<Task, "description" | "time">[],
  hours: number,
): Promise<GeneratedSchedule | null> {
  if (useMockSchedule) {
    return mockSchedule(tasks, hours);
  }

  let completion;
  try {
    completion = await openAi.chat.completions.create({
      model: "gpt-3.5-turbo",
      messages: [
        {
          role: "system",
          content:
            "you are an expert daily planner. you will be given a list of main tasks and an estimated time to complete each task. You will also receive the total amount of hours to be worked that day. Your job is to return a detailed plan of how to achieve those tasks by breaking each task down into at least 3 subtasks each. MAKE SURE TO ALWAYS CREATE AT LEAST 3 SUBTASKS FOR EACH MAIN TASK PROVIDED BY THE USER! YOU WILL BE REWARDED IF YOU DO.",
        },
        {
          role: "user",
          content: `I will work ${hours} hours today. Here are the tasks I have to complete: ${JSON.stringify(tasks)}. Please help me plan my day by breaking the tasks down into actionable subtasks with time and priority status.`,
        },
      ],
      tools: [
        {
          type: "function",
          function: {
            name: "parseTodaysSchedule",
            description: "parses the days tasks and returns a schedule",
            parameters: z.toJSONSchema(generatedScheduleSchema),
          },
        },
      ],
      tool_choice: {
        type: "function",
        function: { name: "parseTodaysSchedule" },
      },
      temperature: 1,
    });
  } catch (error) {
    if (
      error instanceof OpenAI.AuthenticationError ||
      (error instanceof OpenAI.APIError && error.status === 401)
    ) {
      throw new HttpError(
        502,
        "OpenAI API Key 无效，请在 .env.server 中配置真实的 OPENAI_API_KEY。",
      );
    }
    if (error instanceof OpenAI.APIConnectionError) {
      throw new HttpError(
        502,
        "无法连接 OpenAI。请检查网络或代理，或设置 OPENAI_BASE_URL / AI_MOCK_SCHEDULE=true。",
      );
    }
    throw error;
  }
  const argumentsJson = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;

  return argumentsJson === undefined
    ? null
    : generatedScheduleSchema.parse(JSON.parse(argumentsJson));
}
