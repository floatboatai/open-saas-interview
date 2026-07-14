import {
  AnimationGenerationStatus,
  AnimationRenderStatus,
} from "@prisma/client";
import { env, prisma } from "wasp/server";
import type { GenerateAnimationInBackground } from "wasp/server/jobs";
import { resolveAliyunCredentials } from "./aliyunCredentials";
import {
  AnimationPromptRejectedError,
  AnimationProviderConfigurationError,
  createAnimationProvider,
} from "./provider";
import {
  ANIMATION_HEIGHT,
  ANIMATION_WIDTH,
  AnimationHtmlValidationError,
  validateAnimationHtml,
} from "./validation";

type GenerationJobArgs = {
  animationId: string;
  userId: string;
};

export const generateAnimationInBackground: GenerateAnimationInBackground<
  GenerationJobArgs,
  void
> = async ({ animationId, userId }) => {
  const animation = await prisma.animation.findFirst({
    where: {
      id: animationId,
      userId,
      generationStatus: AnimationGenerationStatus.GENERATING,
    },
  });
  if (!animation) return;

  try {
    const aliyunCredentials =
      env.AI_PROVIDER === "aliyun"
        ? resolveAliyunCredentials({
            apiKey: env.DASHSCOPE_API_KEY,
            baseUrl: env.DASHSCOPE_BASE_URL,
            csvPath: env.DASHSCOPE_CONFIG_CSV,
          })
        : null;
    const provider = createAnimationProvider({
      provider: env.AI_PROVIDER,
      apiKey:
        env.AI_PROVIDER === "aliyun"
          ? aliyunCredentials!.apiKey
          : env.OPENAI_API_KEY,
      model: env.AI_ANIMATION_MODEL,
      baseUrl:
        env.AI_PROVIDER === "aliyun" ? aliyunCredentials!.baseUrl : undefined,
      mock: env.AI_ANIMATION_MOCK_MODE,
    });
    await provider.assertPromptAllowed(animation.prompt);
    const generationRequest = {
      prompt: animation.prompt,
      durationMs: animation.durationMs,
      width: ANIMATION_WIDTH,
      height: ANIMATION_HEIGHT,
    };
    let generated = await provider.generate(generationRequest);
    let html: string;
    try {
      html = validateAnimationHtml(
        generated.html,
        env.AI_ANIMATION_MAX_HTML_BYTES,
      );
    } catch (error) {
      if (!(error instanceof AnimationHtmlValidationError)) throw error;

      // Model output is untrusted. Give the provider one bounded opportunity to
      // regenerate from the original prompt with the validator's safe summary.
      generated = await provider.generate({
        ...generationRequest,
        prompt: `${animation.prompt}\n\nThe previous generated HTML was rejected by the server validator: ${error.message}. Regenerate the complete animation without the rejected construct. Use no external resources and do not use CSS url(...).`,
      });
      html = validateAnimationHtml(
        generated.html,
        env.AI_ANIMATION_MAX_HTML_BYTES,
      );
    }

    await prisma.$transaction(async (tx) => {
      const completed = await tx.animation.updateMany({
        where: {
          id: animation.id,
          userId,
          generationStatus: AnimationGenerationStatus.GENERATING,
        },
        data: {
          title:
            animation.title === "Generating animation…"
              ? generated.title
              : animation.title,
          html,
          generationStatus: AnimationGenerationStatus.PREVIEW_READY,
          generationErrorCode: null,
          generationErrorMessage: null,
          creditReserved: false,
        },
      });
      if (completed.count !== 1) return;

      await tx.animationRender.upsert({
        where: { animationId: animation.id },
        create: { animationId: animation.id },
        update: {
          status: AnimationRenderStatus.QUEUED,
          progress: 0,
          nextAttemptAt: new Date(),
          leaseOwner: null,
          leaseExpiresAt: null,
          errorCode: null,
          errorMessage: null,
        },
      });
    });
  } catch (error) {
    const errorCode =
      error instanceof AnimationProviderConfigurationError
        ? "PROVIDER_NOT_CONFIGURED"
        : error instanceof AnimationPromptRejectedError
          ? "PROMPT_REJECTED"
          : error instanceof AnimationHtmlValidationError
            ? "HTML_VALIDATION_FAILED"
            : "PROVIDER_FAILED";
    const publicMessage =
      error instanceof AnimationProviderConfigurationError
        ? error.message
        : error instanceof AnimationPromptRejectedError
          ? error.message
          : error instanceof AnimationHtmlValidationError
            ? error.message
            : "The animation provider could not complete this request";
    console.error("Animation generation failed", { animationId, error });

    await prisma.$transaction(async (tx) => {
      const reserved = await tx.animation.updateMany({
        where: {
          id: animation.id,
          userId,
          generationStatus: AnimationGenerationStatus.GENERATING,
          creditReserved: true,
        },
        data: {
          generationStatus: AnimationGenerationStatus.GENERATION_FAILED,
          generationErrorCode: errorCode,
          generationErrorMessage: publicMessage,
          creditReserved: false,
          creditRefunded: true,
        },
      });
      if (reserved.count === 1) {
        await tx.user.update({
          where: { id: userId },
          data: { credits: { increment: 1 } },
        });
        return;
      }
      await tx.animation.updateMany({
        where: {
          id: animation.id,
          userId,
          generationStatus: AnimationGenerationStatus.GENERATING,
        },
        data: {
          generationStatus: AnimationGenerationStatus.GENERATION_FAILED,
          generationErrorCode: errorCode,
          generationErrorMessage: publicMessage,
        },
      });
    });
  }
};
