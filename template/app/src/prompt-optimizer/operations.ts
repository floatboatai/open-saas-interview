import type { User } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import type { OptimizePrompt } from "wasp/server/operations";
import * as z from "zod";
import { SubscriptionStatus } from "../payment/plans";
import {
  createOpenAiClient,
  getOpenAiChatModel,
} from "../server/openaiClient";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  type OptimizationResult,
  optimizationModelResultSchema,
} from "./optimization";

const openAi = createOpenAiClient();

const optimizePromptInputSchema = z.object({
  // 用户提交的原始 Prompt
  prompt: z.string().trim().min(1, "Prompt 不能为空").max(4000),
});

type OptimizePromptInput = z.infer<typeof optimizePromptInputSchema>;

/**
 * 对原始 Prompt 做改写，并对原始/优化两侧多维度评分。
 * 需登录；无订阅时每次成功调用扣 1 credit（规则同 AI Scheduler）。
 */
export const optimizePrompt: OptimizePrompt<
  OptimizePromptInput,
  OptimizationResult
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }

  const { prompt } = ensureArgsSchemaOrThrowHttpError(
    optimizePromptInputSchema,
    rawArgs,
  );

  // 无订阅且无额度时直接拒绝，避免空耗 OpenAI 调用
  if (!isUserSubscribed(context.user) && context.user.credits <= 0) {
    throw new HttpError(
      402,
      "User has no subscription and is out of credits",
    );
  }

  const modelResult = await rewriteAndScorePrompt(prompt);
  if (modelResult === null) {
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  if (!isUserSubscribed(context.user)) {
    await prisma.user.update({
      where: { id: context.user.id },
      data: {
        credits: {
          decrement: 1,
        },
      },
    });
  }

  return {
    originalPrompt: prompt,
    ...modelResult,
  };
};

function isUserSubscribed(user: User) {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

/**
 * 粗略判断原文主语言，用于强约束改写输出语言。
 */
function buildLanguageConstraint(originalPrompt: string): string {
  const cjkCount = (originalPrompt.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latinCount = (originalPrompt.match(/[A-Za-z]/g) ?? []).length;

  if (cjkCount >= 2 && cjkCount >= latinCount) {
    return [
      "LANGUAGE RULE (mandatory):",
      "The original prompt is Chinese.",
      "optimizedPrompt MUST be 100% Chinese characters/punctuation.",
      "Do NOT translate into English.",
      "Do NOT mix English paragraphs into optimizedPrompt (ASCII identifiers are OK if the original already uses them).",
    ].join(" ");
  }

  if (latinCount >= 2 && latinCount > cjkCount * 2) {
    return [
      "LANGUAGE RULE (mandatory):",
      "The original prompt is English.",
      "optimizedPrompt MUST be English.",
      "Do NOT translate into Chinese.",
    ].join(" ");
  }

  return [
    "LANGUAGE RULE (mandatory):",
    "optimizedPrompt MUST use the exact same primary language as the original prompt.",
    "Never translate the optimized prompt into another language.",
  ].join(" ");
}

/**
 * 调用 OpenAI 兼容接口：一次返回优化 Prompt + 原始/优化两侧评分卡。
 * DeepSeek V4 thinking 模式不支持强制 tool_choice，故使用 "auto"。
 */
async function rewriteAndScorePrompt(originalPrompt: string) {
  try {
    const completion = await openAi.chat.completions.create({
      model: getOpenAiChatModel(),
      messages: [
        {
          role: "system",
          content: [
            "You are an expert prompt engineer.",
            "Rewrite the user's prompt to improve Clarity, Specificity, Constraints, and Actionability.",
            "Score BOTH the original and the optimized prompt on those dimensions (1-10 integers) plus an overall score.",
            "Each dimension must include a short rationale in Chinese (at most 40 characters).",
            buildLanguageConstraint(originalPrompt),
            "Do not answer the user's prompt; only rewrite and score.",
            "You MUST call the submitPromptOptimization tool with the result.",
          ].join(" "),
        },
        {
          role: "user",
          content: [
            "Original prompt to rewrite and score:",
            "-----",
            originalPrompt,
            "-----",
            buildLanguageConstraint(originalPrompt),
          ].join("\n"),
        },
      ],
      tools: [
        {
          type: "function",
          function: {
            name: "submitPromptOptimization",
            description:
              "Submit the rewritten prompt (same language as original) and scorecards",
            parameters: z.toJSONSchema(optimizationModelResultSchema),
          },
        },
      ],
      // DeepSeek V4：不可用 forced tool_choice，只能 auto
      tool_choice: "auto",
      temperature: 0.3,
    });

    const gptResponse = completion.choices[0]?.message.tool_calls?.find(
      (call) => call.type === "function",
    )?.function.arguments;

    if (gptResponse === undefined) {
      console.error(
        "rewriteAndScorePrompt: model returned no tool call",
        completion.choices[0]?.message?.content?.slice(0, 200),
      );
      return null;
    }

    return optimizationModelResultSchema.parse(JSON.parse(gptResponse));
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unknown OpenAI-compatible API error";
    console.error("rewriteAndScorePrompt failed:", message);
    throw new HttpError(502, message);
  }
}
