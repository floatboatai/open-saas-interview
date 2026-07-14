import {
  AnimationGenerationStatus,
  AnimationRenderStatus,
  Prisma,
  type User,
} from "@prisma/client";
import { env, HttpError, prisma } from "wasp/server";
import { generateAnimationInBackground } from "wasp/server/jobs";
import {
  deleteFileFromS3,
  getDownloadFileSignedURLFromS3,
} from "../file-upload/s3Utils";
import { SubscriptionStatus } from "../payment/plans";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { ANIMATION_SYSTEM_PROMPT_VERSION } from "./systemPrompt";
import {
  ANIMATION_HEIGHT,
  ANIMATION_WIDTH,
  animationIdInputSchema,
  generateAnimationInputSchema,
  listAnimationsInputSchema,
  renameAnimationInputSchema,
  retryGenerationInputSchema,
} from "./validation";

type OperationContext = {
  user?: User | null;
  entities: {
    Animation: typeof prisma.animation;
    AnimationRender: typeof prisma.animationRender;
    User: typeof prisma.user;
  };
};

type GenerateAnimationArgs = {
  prompt: string;
  title?: string;
  durationMs?: number;
  idempotencyKey: string;
};

function requireUser(context: OperationContext): User {
  if (!context.user) throw new HttpError(401, "Authentication required");
  return context.user;
}

function isSubscribed(user: User) {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

const animationInclude = {
  render: true,
} satisfies Prisma.AnimationInclude;

export async function generateAnimation(
  rawArgs: GenerateAnimationArgs,
  context: OperationContext,
) {
  const user = requireUser(context);
  const args = ensureArgsSchemaOrThrowHttpError(
    generateAnimationInputSchema,
    rawArgs,
  );
  if (args.durationMs > env.AI_ANIMATION_MAX_DURATION_MS) {
    throw new HttpError(
      400,
      `Animation duration cannot exceed ${env.AI_ANIMATION_MAX_DURATION_MS}ms`,
    );
  }

  const existing = await context.entities.Animation.findUnique({
    where: {
      userId_idempotencyKey: {
        userId: user.id,
        idempotencyKey: args.idempotencyKey,
      },
    },
    include: animationInclude,
  });
  if (existing) return existing;

  let animation;
  try {
    animation = await prisma.$transaction(async (tx) => {
      const duplicate = await tx.animation.findUnique({
        where: {
          userId_idempotencyKey: {
            userId: user.id,
            idempotencyKey: args.idempotencyKey,
          },
        },
        include: animationInclude,
      });
      if (duplicate) return duplicate;

      const reserveCredit = !isSubscribed(user);
      if (reserveCredit) {
        const debit = await tx.user.updateMany({
          where: { id: user.id, credits: { gt: 0 } },
          data: { credits: { decrement: 1 } },
        });
        if (debit.count !== 1) {
          throw new HttpError(
            402,
            "An active subscription or at least one credit is required",
          );
        }
      }

      return tx.animation.create({
        data: {
          userId: user.id,
          title: args.title ?? "Generating animation…",
          prompt: args.prompt,
          systemPromptVersion: ANIMATION_SYSTEM_PROMPT_VERSION,
          provider: env.AI_PROVIDER,
          model: env.AI_ANIMATION_MODEL,
          durationMs: args.durationMs,
          width: ANIMATION_WIDTH,
          height: ANIMATION_HEIGHT,
          idempotencyKey: args.idempotencyKey,
          creditReserved: reserveCredit,
        },
        include: animationInclude,
      });
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const duplicate = await context.entities.Animation.findUnique({
        where: {
          userId_idempotencyKey: {
            userId: user.id,
            idempotencyKey: args.idempotencyKey,
          },
        },
        include: animationInclude,
      });
      if (duplicate) return duplicate;
    }
    throw error;
  }

  if (animation.generationStatus !== AnimationGenerationStatus.GENERATING) {
    return animation;
  }

  try {
    await generateAnimationInBackground.submit(
      { animationId: animation.id, userId: user.id },
      {
        retryLimit: 2,
        retryDelay: 30,
        retryBackoff: true,
        expireInSeconds: 300,
      },
    );
    return animation;
  } catch (error) {
    console.error("Could not enqueue animation generation", {
      animationId: animation.id,
      error,
    });
    await prisma.$transaction(async (tx) => {
      const reserved = await tx.animation.updateMany({
        where: {
          id: animation.id,
          userId: user.id,
          creditReserved: true,
        },
        data: {
          generationStatus: AnimationGenerationStatus.GENERATION_FAILED,
          generationErrorCode: "QUEUE_UNAVAILABLE",
          generationErrorMessage:
            "Animation generation is temporarily unavailable. Please retry.",
          creditReserved: false,
          creditRefunded: true,
        },
      });
      if (reserved.count === 1) {
        await tx.user.update({
          where: { id: user.id },
          data: { credits: { increment: 1 } },
        });
      } else {
        await tx.animation.update({
          where: { id: animation.id, userId: user.id },
          data: {
            generationStatus: AnimationGenerationStatus.GENERATION_FAILED,
            generationErrorCode: "QUEUE_UNAVAILABLE",
            generationErrorMessage:
              "Animation generation is temporarily unavailable. Please retry.",
          },
        });
      }
    });
    throw new HttpError(
      503,
      "Animation generation is temporarily unavailable. Please retry.",
    );
  }
}

export async function getAnimations(
  rawArgs: { cursor?: string; pageSize?: number },
  context: OperationContext,
) {
  const user = requireUser(context);
  const args = ensureArgsSchemaOrThrowHttpError(
    listAnimationsInputSchema,
    rawArgs,
  );
  const rows = await context.entities.Animation.findMany({
    where: { userId: user.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: args.pageSize + 1,
    ...(args.cursor ? { cursor: { id: args.cursor }, skip: 1 } : {}),
    include: animationInclude,
  });
  const hasMore = rows.length > args.pageSize;
  const items = hasMore ? rows.slice(0, args.pageSize) : rows;
  return {
    items,
    nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
  };
}

export async function getAnimation(
  rawArgs: { id: string },
  context: OperationContext,
) {
  const user = requireUser(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(
    animationIdInputSchema,
    rawArgs,
  );
  const animation = await context.entities.Animation.findFirst({
    where: { id, userId: user.id },
    include: animationInclude,
  });
  if (!animation) throw new HttpError(404, "Animation not found");
  return animation;
}

export async function retryAnimationGeneration(
  rawArgs: { id: string; idempotencyKey: string },
  context: OperationContext,
) {
  const user = requireUser(context);
  const args = ensureArgsSchemaOrThrowHttpError(
    retryGenerationInputSchema,
    rawArgs,
  );
  const failed = await context.entities.Animation.findFirst({
    where: {
      id: args.id,
      userId: user.id,
      generationStatus: AnimationGenerationStatus.GENERATION_FAILED,
    },
  });
  if (!failed) {
    throw new HttpError(409, "Only failed generations can be retried");
  }
  return generateAnimation(
    {
      prompt: failed.prompt,
      title: failed.title,
      durationMs: failed.durationMs,
      idempotencyKey: args.idempotencyKey,
    },
    context,
  );
}

export async function retryAnimationRender(
  rawArgs: { id: string },
  context: OperationContext,
) {
  const user = requireUser(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(
    animationIdInputSchema,
    rawArgs,
  );
  const animation = await context.entities.Animation.findFirst({
    where: { id, userId: user.id },
    include: animationInclude,
  });
  if (
    !animation?.render ||
    animation.render.status !== AnimationRenderStatus.FAILED
  ) {
    throw new HttpError(409, "Only failed renders can be retried");
  }
  await context.entities.AnimationRender.update({
    where: { id: animation.render.id },
    data: {
      status: AnimationRenderStatus.QUEUED,
      progress: 0,
      attemptCount: 0,
      nextAttemptAt: new Date(),
      leaseOwner: null,
      leaseExpiresAt: null,
      errorCode: null,
      errorMessage: null,
      startedAt: null,
      completedAt: null,
    },
  });
  return getAnimation({ id }, context);
}

export async function renameAnimation(
  rawArgs: { id: string; title: string },
  context: OperationContext,
) {
  const user = requireUser(context);
  const args = ensureArgsSchemaOrThrowHttpError(
    renameAnimationInputSchema,
    rawArgs,
  );
  const result = await context.entities.Animation.updateMany({
    where: { id: args.id, userId: user.id },
    data: { title: args.title },
  });
  if (result.count !== 1) throw new HttpError(404, "Animation not found");
  return getAnimation({ id: args.id }, context);
}

export async function deleteAnimation(
  rawArgs: { id: string },
  context: OperationContext,
) {
  const user = requireUser(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(
    animationIdInputSchema,
    rawArgs,
  );
  const animation = await context.entities.Animation.findFirst({
    where: { id, userId: user.id },
    include: animationInclude,
  });
  if (!animation) throw new HttpError(404, "Animation not found");

  if (animation.render) {
    const markedForDeletion = await context.entities.AnimationRender.updateMany(
      {
        where: {
          id: animation.render.id,
          status: { not: AnimationRenderStatus.RENDERING },
        },
        data: { status: AnimationRenderStatus.DELETING },
      },
    );
    if (markedForDeletion.count !== 1) {
      throw new HttpError(
        409,
        "The animation is currently rendering; try deleting it again shortly",
      );
    }
    const keys = [
      animation.render.mp4S3Key,
      animation.render.webmS3Key,
      animation.render.posterS3Key,
    ].filter((key): key is string => Boolean(key));
    try {
      await Promise.all(keys.map((s3Key) => deleteFileFromS3({ s3Key })));
    } catch (error) {
      await context.entities.AnimationRender.update({
        where: { id: animation.render.id },
        data: {
          status: AnimationRenderStatus.FAILED,
          errorCode: "DELETE_FAILED",
          errorMessage: "Generated files could not be deleted",
        },
      });
      console.error("Animation S3 cleanup failed", { animationId: id, error });
      throw new HttpError(502, "Generated files could not be deleted");
    }
  }

  await context.entities.Animation.delete({ where: { id, userId: user.id } });
  return { id };
}

export async function getAnimationDownloadUrls(
  rawArgs: { id: string },
  context: OperationContext,
) {
  const user = requireUser(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(
    animationIdInputSchema,
    rawArgs,
  );
  const animation = await context.entities.Animation.findFirst({
    where: { id, userId: user.id },
    include: animationInclude,
  });
  const render = animation?.render;
  if (
    !render ||
    render.status !== AnimationRenderStatus.SUCCEEDED ||
    !render.mp4S3Key ||
    !render.webmS3Key
  ) {
    throw new HttpError(409, "Video downloads are not ready");
  }
  const [mp4Url, webmUrl] = await Promise.all([
    getDownloadFileSignedURLFromS3({
      s3Key: render.mp4S3Key,
      expiresIn: 900,
    }),
    getDownloadFileSignedURLFromS3({
      s3Key: render.webmS3Key,
      expiresIn: 900,
    }),
  ]);
  return { mp4Url, webmUrl, expiresInSeconds: 900 };
}
