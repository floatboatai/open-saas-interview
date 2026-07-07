import { type HtmlAnimation } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import type {
  GenerateHtmlAnimation,
  GetHtmlAnimations,
} from "wasp/server/operations";
import * as z from "zod";
import {
  AI_GENERATE_HTML_ANIMATION_MODEL,
  type AiTokenUsage,
} from "../ai/cost";
import { getOpenAiClient } from "../ai/openaiClient";
import { isUserSubscribed } from "../ai/subscription";
import {
  AI_OPERATION_GENERATE_HTML_ANIMATION,
  beginAiUsage,
  buildAiUsageSuccessData,
  createAiRequestHash,
  failAiUsage,
} from "../ai/usageControl";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { HtmlAnimationSecurityError, sanitizeHtmlAnimation } from "./htmlSecurity";
import {
  HTML_ANIMATION_STATUS,
  htmlAnimationResultSchema,
  type HtmlAnimationResult,
} from "./schemas";

const generateHtmlAnimationInputSchema = z.object({
  prompt: z.string().trim().min(1).max(4000),
  idempotencyKey: z.string().uuid(),
});

type GenerateHtmlAnimationInput = z.infer<
  typeof generateHtmlAnimationInputSchema
>;

export const generateHtmlAnimation: GenerateHtmlAnimation<
  GenerateHtmlAnimationInput,
  HtmlAnimationResult
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }

  const userId = context.user.id;
  const { prompt, idempotencyKey } = ensureArgsSchemaOrThrowHttpError(
    generateHtmlAnimationInputSchema,
    rawArgs,
  );

  const requestHash = createAiRequestHash({ prompt });
  const usageAttempt = await beginAiUsage({
    user: context.user,
    operation: AI_OPERATION_GENERATE_HTML_ANIMATION,
    idempotencyKey,
    requestHash,
    isUserSubscribed: isUserSubscribed(context.user),
  });

  if (usageAttempt.kind === "alreadySucceeded") {
    if (!usageAttempt.resultPayload) {
      throw new HttpError(500, "Cached HTML animation is missing.");
    }

    return htmlAnimationResultSchema.parse(
      JSON.parse(usageAttempt.resultPayload),
    );
  }

  try {
    const generation = await generateHtmlAnimationWithGpt(prompt);
    const sanitizedHtml = sanitizeHtmlAnimation(generation.result.htmlContent);

    const createdAnimation = await prisma.$transaction(async (tx) => {
      const htmlAnimation = await tx.htmlAnimation.create({
        data: {
          user: { connect: { id: userId } },
          prompt,
          htmlContent: sanitizedHtml,
          status: HTML_ANIMATION_STATUS.Succeeded,
        },
      });

      const resultPayload = JSON.stringify({
        id: htmlAnimation.id,
        htmlContent: sanitizedHtml,
      });

      await tx.aiUsageLog.update({
        where: { id: usageAttempt.logId },
        data: buildAiUsageSuccessData({
          model: AI_GENERATE_HTML_ANIMATION_MODEL,
          tokenUsage: generation.tokenUsage,
          resultPayload,
        }),
      });

      return htmlAnimation;
    });

    return {
      id: createdAnimation.id,
      htmlContent: createdAnimation.htmlContent,
    };
  } catch (error) {
    const errorMessage =
      error instanceof HtmlAnimationSecurityError
        ? error.message
        : error instanceof Error
          ? error.message
          : "Unknown HTML animation error";

    try {
      await failAiUsage({
        logId: usageAttempt.logId,
        userId,
        shouldRefundCredit: usageAttempt.shouldRefundCredit,
        errorMessage,
      });
    } catch (loggingError) {
      console.error("Failed to update AI usage log after HTML animation error", {
        originalError: error,
        loggingError,
      });
    }

    if (error instanceof HttpError) {
      throw error;
    }

    if (error instanceof HtmlAnimationSecurityError) {
      throw new HttpError(400, error.message);
    }

    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }
};

export const getHtmlAnimations: GetHtmlAnimations<
  void,
  HtmlAnimation[]
> = async (_args, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  return context.entities.HtmlAnimation.findMany({
    where: {
      user: {
        id: context.user.id,
      },
      status: HTML_ANIMATION_STATUS.Succeeded,
    },
    orderBy: {
      createdAt: "desc",
    },
    take: 20,
  });
};

async function generateHtmlAnimationWithGpt(prompt: string) {
  const openAi = getOpenAiClient();

  const completion = await openAi.chat.completions.create({
    model: AI_GENERATE_HTML_ANIMATION_MODEL,
    messages: [
      {
        role: "system",
        content:
          "Generate a self-contained HTML/CSS/JS animation snippet using only whitelisted tags (div, span, style, canvas, svg, script). Do not use external URLs, network requests, localStorage, inline event handlers, or iframe/object/embed tags. Return JSON only.",
      },
      {
        role: "user",
        content: `Create an animated HTML artifact for this prompt:\n\n${prompt}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "htmlAnimation",
        schema: z.toJSONSchema(
          z.object({
            htmlContent: z.string().min(1),
          }),
        ),
      },
    },
    temperature: 0.8,
  });

  const content = completion.choices[0]?.message?.content;
  if (!content) {
    throw new Error("OpenAI did not return an HTML animation.");
  }

  const parsed = z
    .object({
      htmlContent: z.string().min(1),
    })
    .parse(JSON.parse(content));

  return {
    result: parsed,
    tokenUsage: {
      promptTokens: completion.usage?.prompt_tokens,
      completionTokens: completion.usage?.completion_tokens,
      totalTokens: completion.usage?.total_tokens,
    } satisfies AiTokenUsage,
  };
}
