/**
 * AI Client — 提取后的 OpenAI 调用服务
 *
 * 将 OpenAI SDK 的调用逻辑从 operations.ts 中提取为独立模块，
 * 便于单元测试 Mock 和未来模型切换（如 GPT-4o、Claude）时无缝替换。
 *
 * 设计决策：
 * - 使用 Function Calling（tool_use）模式，让模型返回结构化 JSON 而非自由文本
 * - 返回原始 usage 信息，供 AiGuardian 进行 Token 精细化计量
 */
import OpenAI from "openai";
import { env } from "wasp/server";
import type { Task } from "wasp/entities";
import * as z from "zod";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";

/** OpenAI API 调用的返回结果 */
export interface AiClientResult {
  /** 解析后的日程规划结果，null 表示模型未返回有效输出 */
  schedule: GeneratedSchedule | null;
  /** Token 用量统计 */
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  /** 使用的模型标识 */
  model: string;
}

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });

/**
 * 调用 OpenAI 生成日程规划。
 *
 * 使用 Function Calling 模式让模型返回符合 generatedScheduleSchema 的结构化数据。
 *
 * @param tasks - 用户的任务列表
 * @param hours - 当日可工作小时数
 * @returns AiClientResult 包含日程规划结果和 Token 用量
 * @throws 当 OpenAI SDK 抛出异常时，异常会冒泡到调用方（operations.ts 的 try/catch）
 */
export async function generateScheduleWithGpt(
  tasks: Task[],
  hours: number,
): Promise<AiClientResult> {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));

  const model = "gpt-3.5-turbo";

  const completion = await openAi.chat.completions.create({
    model,
    messages: [
      {
        role: "system",
        content:
          "you are an expert daily planner. you will be given a list of main tasks and an estimated time to complete each task. You will also receive the total amount of hours to be worked that day. Your job is to return a detailed plan of how to achieve those tasks by breaking each task down into at least 3 subtasks each. MAKE SURE TO ALWAYS CREATE AT LEAST 3 SUBTASKS FOR EACH MAIN TASK PROVIDED BY THE USER! YOU WILL BE REWARDED IF YOU DO.",
      },
      {
        role: "user",
        content: `I will work ${hours} hours today. Here are the tasks I have to complete: ${JSON.stringify(
          parsedTasks,
        )}. Please help me plan my day by breaking the tasks down into actionable subtasks with time and priority status.`,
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
      function: {
        name: "parseTodaysSchedule",
      },
    },
    temperature: 1,
  });

  const gptResponse = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;

  const schedule =
    gptResponse !== undefined
      ? generatedScheduleSchema.parse(JSON.parse(gptResponse))
      : null;

  return {
    schedule,
    usage: {
      promptTokens: completion.usage?.prompt_tokens ?? 0,
      completionTokens: completion.usage?.completion_tokens ?? 0,
      totalTokens: completion.usage?.total_tokens ?? 0,
    },
    model,
  };
}
