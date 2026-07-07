import { type PromptOptimization } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import type {
  GetPromptOptimizations,
  OptimizePrompt,
} from "wasp/server/operations";
import * as z from "zod";
import {
  AI_OPTIMIZE_PROMPT_MODEL,
  type AiTokenUsage,
} from "../ai/cost";
import { getOpenAiClient } from "../ai/openaiClient";
import { isUserSubscribed } from "../ai/subscription";
import {
  AI_OPERATION_OPTIMIZE_PROMPT,
  beginAiUsage,
  buildAiUsageSuccessData,
  createAiRequestHash,
  failAiUsage,
} from "../ai/usageControl";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  promptOptimizationResultSchema,
  type PromptOptimizationResult,
} from "./schemas";

const optimizePromptInputSchema = z.object({
  prompt: z.string().trim().min(1).max(4000),
  idempotencyKey: z.string().uuid(),
});

type OptimizePromptInput = z.infer<typeof optimizePromptInputSchema>;

export const optimizePrompt: OptimizePrompt<
  OptimizePromptInput,
  PromptOptimizationResult
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }

  const userId = context.user.id;
  const { prompt, idempotencyKey } = ensureArgsSchemaOrThrowHttpError(
    optimizePromptInputSchema,
    rawArgs,
  );

  const requestHash = createAiRequestHash({ prompt });
  const usageAttempt = await beginAiUsage({
    user: context.user,
    operation: AI_OPERATION_OPTIMIZE_PROMPT,
    idempotencyKey,
    requestHash,
    isUserSubscribed: isUserSubscribed(context.user),
  });

  if (usageAttempt.kind === "alreadySucceeded") {
    if (!usageAttempt.resultPayload) {
      throw new HttpError(500, "Cached prompt optimization is missing.");
    }

    return promptOptimizationResultSchema.parse(
      JSON.parse(usageAttempt.resultPayload),
    );
  }

  try {
    const generation = await optimizePromptWithGpt(prompt);
    const resultPayload = JSON.stringify(generation.result);

    await prisma.$transaction(async (tx) => {
      await tx.promptOptimization.create({
        data: {
          user: { connect: { id: userId } },
          originalPrompt: prompt,
          optimizedPrompt: generation.result.optimizedPrompt,
          clarityScore: generation.result.clarityScore,
          specificityScore: generation.result.specificityScore,
          safetyScore: generation.result.safetyScore,
          suggestions: generation.result.suggestions,
        },
      });

      await tx.aiUsageLog.update({
        where: { id: usageAttempt.logId },
        data: buildAiUsageSuccessData({
          model: AI_OPTIMIZE_PROMPT_MODEL,
          tokenUsage: generation.tokenUsage,
          resultPayload,
        }),
      });
    });

    return generation.result;
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown prompt optimization error";

    try {
      await failAiUsage({
        logId: usageAttempt.logId,
        userId,
        shouldRefundCredit: usageAttempt.shouldRefundCredit,
        errorMessage,
      });
    } catch (loggingError) {
      console.error("Failed to update AI usage log after prompt optimization error", {
        originalError: error,
        loggingError,
      });
    }

    if (error instanceof HttpError) {
      throw error;
    }

    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }
};

export const getPromptOptimizations: GetPromptOptimizations<
  void,
  PromptOptimization[]
> = async (_args, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  return context.entities.PromptOptimization.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
    orderBy: {
      createdAt: "desc",
    },
    take: 20,
  });
};

async function optimizePromptWithGpt(prompt: string) {
  const openAi = getOpenAiClient();

  const completion = await openAi.chat.completions.create({
    model: AI_OPTIMIZE_PROMPT_MODEL,
    messages: [
      {
        role: "system",
        content:
          "You rewrite user prompts to be clearer, more specific, and safer for AI generation. Return JSON only.",
      },
      {
        role: "user",
        content: `Improve this prompt:\n\n${prompt}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "promptOptimization",
        schema: z.toJSONSchema(promptOptimizationResultSchema),
      },
    },
    temperature: 0.4,
  });

  const content = completion.choices[0]?.message?.content;
  if (!content) {
    throw new Error("OpenAI did not return a prompt optimization.");
  }

  return {
    result: promptOptimizationResultSchema.parse(JSON.parse(content)),
    tokenUsage: {
      promptTokens: completion.usage?.prompt_tokens,
      completionTokens: completion.usage?.completion_tokens,
      totalTokens: completion.usage?.total_tokens,
    } satisfies AiTokenUsage,
  };
}
