import { Prisma } from "@prisma/client";
import { readFile } from "node:fs/promises";
import type { HtmlAnimation, User } from "wasp/entities";
import { env, HttpError, prisma } from "wasp/server";
import { renderAnimationExportJob } from "wasp/server/jobs";
import type {
  CancelAnimationExport,
  CreateAnimationExport,
  DeleteHtmlAnimation,
  GenerateHtmlAnimation,
  GetAnimationExportDownloadUrl,
  GetAnimationStudioData,
  GetHtmlAnimation,
  RetryAnimationExport,
} from "wasp/server/operations";
import * as z from "zod";
import { getDownloadFileSignedURLFromS3 } from "../file-upload/s3Utils";
import { SubscriptionStatus } from "../payment/plans";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  ANIMATION_CATEGORIES,
  ASPECT_RATIOS,
  CANVAS_DIMENSIONS,
  DAILY_SUBSCRIBED_ATTEMPT_LIMIT,
  EXPORT_FORMATS,
  EXPORT_FPS_OPTIONS,
  EXPORT_RESOLUTIONS,
  MAX_EXPORT_DURATION_SECONDS,
  MAX_EXPORT_LOOPS,
  MAX_GENERATION_DURATION_SECONDS,
  MIN_EXPORT_LOOPS,
  MIN_GENERATION_DURATION_SECONDS,
  motionBriefSchema,
  type AnimationCategory,
  type AspectRatio,
  type ExportFormat,
  type ExportFps,
  type ExportResolution,
  type MotionBrief,
} from "./contract";
import {
  deleteAnimationExport,
  getLocalAnimationExportPath,
} from "./exportStorage";
import { generateAnimationArtifact } from "./provider";
import { buildSafeAnimationDocument } from "./safeDocument";
import type {
  AnimationExportDownload,
  AnimationExportDTO,
  AnimationStudioData,
  HtmlAnimationDetail,
  HtmlAnimationDTO,
} from "./types";

const MAX_ACTIVE_EXPORTS_PER_USER = 3;
const ACTIVE_EXPORT_STATUSES = ["QUEUED", "RENDERING", "ENCODING", "CANCELING"];

//#region Queries
export const getAnimationStudioData: GetAnimationStudioData<
  void,
  AnimationStudioData
> = async (_args, context) => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }

  const utcDayStart = getUtcDayStart();
  const [animations, exports, generationAttempts] = await Promise.all([
    context.entities.HtmlAnimation.findMany({
      where: { userId: context.user.id },
      orderBy: { createdAt: "desc" },
      take: 60,
    }),
    context.entities.AnimationExport.findMany({
      where: { userId: context.user.id },
      orderBy: { createdAt: "desc" },
      take: 60,
    }),
    context.entities.HtmlAnimation.count({
      where: {
        userId: context.user.id,
        createdAt: { gte: utcDayStart },
      },
    }),
  ]);

  return {
    user: {
      username: context.user.username,
      email: context.user.email,
      credits: context.user.credits,
      isSubscribed: isUserSubscribed(context.user),
      dailyAttemptsRemaining: Math.max(
        0,
        DAILY_SUBSCRIBED_ATTEMPT_LIMIT - generationAttempts,
      ),
    },
    animations: animations.map(toHtmlAnimationDTO),
    exports: exports.map(toAnimationExportDTO),
  };
};

const getHtmlAnimationInputSchema = z.object({
  id: z.string().nonempty(),
});

export const getHtmlAnimation: GetHtmlAnimation<
  z.infer<typeof getHtmlAnimationInputSchema>,
  HtmlAnimationDetail
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }

  const { id } = ensureArgsSchemaOrThrowHttpError(
    getHtmlAnimationInputSchema,
    rawArgs,
  );

  const animation = await context.entities.HtmlAnimation.findFirst({
    where: { id, userId: context.user.id },
    include: {
      exports: {
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!animation) {
    throw new HttpError(404, "Animation not found");
  }

  return {
    ...toHtmlAnimationDTO(animation),
    exports: animation.exports.map(toAnimationExportDTO),
  };
};
//#endregion

//#region Actions
const generateHtmlAnimationInputSchema = z.object({
  prompt: z.string().trim().min(20).max(2000),
  category: z.enum(ANIMATION_CATEGORIES),
  aspectRatio: z.enum(ASPECT_RATIOS),
  durationSeconds: z.coerce
    .number()
    .int()
    .min(MIN_GENERATION_DURATION_SECONDS)
    .max(MAX_GENERATION_DURATION_SECONDS),
  loop: z.boolean(),
  requestKey: z
    .string()
    .min(8)
    .max(80)
    .regex(/^[A-Za-z0-9._-]+$/),
});

export const generateHtmlAnimation: GenerateHtmlAnimation<
  z.infer<typeof generateHtmlAnimationInputSchema>,
  HtmlAnimationDTO
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }

  const args = ensureArgsSchemaOrThrowHttpError(
    generateHtmlAnimationInputSchema,
    rawArgs,
  );
  const subscribed = isUserSubscribed(context.user);

  if (subscribed) {
    await ensureDailyAttemptAvailable(context.user.id, context.entities);
  } else {
    const reserved = await prisma.user.updateMany({
      where: { id: context.user.id, credits: { gte: 1 } },
      data: { credits: { decrement: 1 } },
    });
    if (reserved.count === 0) {
      throw new HttpError(402, "No animation credits remaining");
    }
  }

  const canvas = CANVAS_DIMENSIONS[args.aspectRatio].STANDARD;
  let animation: HtmlAnimation;
  try {
    animation = await context.entities.HtmlAnimation.create({
      data: {
        userId: context.user.id,
        originalPrompt: args.prompt,
        optimizedPrompt: "",
        motionBrief: {},
        title: "Generating animation",
        summary: "",
        category: args.category,
        aspectRatio: args.aspectRatio,
        durationSeconds: args.durationSeconds,
        loop: args.loop,
        width: canvas.width,
        height: canvas.height,
        bodyHtml: "",
        css: "",
        javascript: "",
        accessibilityNotes: "",
        modelProvider: "pending",
        modelName: "pending",
        status: "PENDING",
        requestKey: args.requestKey,
        creditReserved: !subscribed,
      },
    });
  } catch (error) {
    if (!subscribed) {
      await refundUserCredit(context.user.id);
    }

    if (isPrismaUniqueConflict(error)) {
      const existing = await context.entities.HtmlAnimation.findUnique({
        where: {
          userId_requestKey: {
            userId: context.user.id,
            requestKey: args.requestKey,
          },
        },
      });
      if (existing) {
        return toHtmlAnimationDTO(existing);
      }
    }
    throw error;
  }

  try {
    const result = await generateAnimationArtifact({
      prompt: args.prompt,
      category: args.category,
      aspectRatio: args.aspectRatio,
      durationSeconds: args.durationSeconds,
      loop: args.loop,
      width: canvas.width,
      height: canvas.height,
    });

    // Building the document runs the security and size checks before persistence.
    buildSafeAnimationDocument(result, {
      width: canvas.width,
      height: canvas.height,
      durationSeconds: args.durationSeconds,
    });

    const savedAnimation = await context.entities.HtmlAnimation.update({
      where: { id: animation.id },
      data: {
        optimizedPrompt: result.optimizedPrompt,
        motionBrief: result.motionBrief,
        title: result.title,
        summary: result.summary,
        bodyHtml: result.bodyHtml,
        css: result.css,
        javascript: result.javascript,
        accessibilityNotes: result.accessibilityNotes,
        modelProvider: result.provider,
        modelName: result.model,
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
        status: "SUCCEEDED",
        error: null,
      },
    });

    return toHtmlAnimationDTO(savedAnimation);
  } catch (error) {
    const message = getErrorMessage(error).slice(0, 500);
    await failAnimationAndRefund(animation.id, context.user.id, message);

    throw new HttpError(502, "Animation generation failed. Credit refunded.");
  }
};

const createAnimationExportInputSchema = z.object({
  animationId: z.string().nonempty(),
  format: z.enum(EXPORT_FORMATS),
  resolution: z.enum(EXPORT_RESOLUTIONS),
  fps: z.coerce
    .number()
    .int()
    .refine((fps): fps is ExportFps =>
      EXPORT_FPS_OPTIONS.includes(fps as ExportFps),
    ),
  loops: z.coerce.number().int().min(MIN_EXPORT_LOOPS).max(MAX_EXPORT_LOOPS),
});

export const createAnimationExport: CreateAnimationExport<
  z.infer<typeof createAnimationExportInputSchema>,
  AnimationExportDTO
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }

  const args = ensureArgsSchemaOrThrowHttpError(
    createAnimationExportInputSchema,
    rawArgs,
  );
  const exportRecord = await createOwnedExport({
    args,
    userId: context.user.id,
    entities: context.entities,
    retryOfId: null,
  });
  return toAnimationExportDTO(exportRecord);
};

const retryAnimationExportInputSchema = z.object({
  exportId: z.string().nonempty(),
});

export const retryAnimationExport: RetryAnimationExport<
  z.infer<typeof retryAnimationExportInputSchema>,
  AnimationExportDTO
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }

  const { exportId } = ensureArgsSchemaOrThrowHttpError(
    retryAnimationExportInputSchema,
    rawArgs,
  );
  const failedExport = await context.entities.AnimationExport.findFirst({
    where: {
      id: exportId,
      userId: context.user.id,
      status: { in: ["FAILED", "CANCELED"] },
    },
    include: { animation: true },
  });

  if (!failedExport) {
    throw new HttpError(404, "Retryable export not found");
  }

  const exportRecord = await createOwnedExport({
    args: {
      animationId: failedExport.animationId,
      format: failedExport.format as ExportFormat,
      resolution: failedExport.resolution as ExportResolution,
      fps: failedExport.fps as ExportFps,
      loops: failedExport.loops,
    },
    userId: context.user.id,
    entities: context.entities,
    retryOfId: failedExport.id,
  });

  return toAnimationExportDTO(exportRecord);
};

const cancelAnimationExportInputSchema = z.object({
  exportId: z.string().nonempty(),
});

export const cancelAnimationExport: CancelAnimationExport<
  z.infer<typeof cancelAnimationExportInputSchema>,
  AnimationExportDTO
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }

  const { exportId } = ensureArgsSchemaOrThrowHttpError(
    cancelAnimationExportInputSchema,
    rawArgs,
  );
  const canceled = await context.entities.AnimationExport.updateMany({
    where: {
      id: exportId,
      userId: context.user.id,
      status: { in: ["QUEUED", "RENDERING", "ENCODING"] },
    },
    data: { status: "CANCELING", stage: "CANCELING" },
  });

  if (canceled.count === 0) {
    throw new HttpError(409, "Export can no longer be canceled");
  }

  const exportRecord = await context.entities.AnimationExport.findUniqueOrThrow(
    {
      where: { id: exportId },
    },
  );
  return toAnimationExportDTO(exportRecord);
};

const downloadAnimationExportInputSchema = z.object({
  exportId: z.string().nonempty(),
});

export const getAnimationExportDownloadUrl: GetAnimationExportDownloadUrl<
  z.infer<typeof downloadAnimationExportInputSchema>,
  AnimationExportDownload
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }

  const { exportId } = ensureArgsSchemaOrThrowHttpError(
    downloadAnimationExportInputSchema,
    rawArgs,
  );
  const exportRecord = await context.entities.AnimationExport.findFirst({
    where: {
      id: exportId,
      userId: context.user.id,
      status: "SUCCEEDED",
      outputS3Key: { not: null },
    },
  });

  if (!exportRecord?.outputS3Key) {
    throw new HttpError(404, "Completed export not found");
  }

  if (env.ANIMATION_EXPORT_STORAGE === "local") {
    const video = await readFile(
      getLocalAnimationExportPath(exportRecord.outputS3Key),
    );
    const mimeType = exportRecord.format === "MP4" ? "video/mp4" : "video/webm";

    return {
      url: `data:${mimeType};base64,${video.toString("base64")}`,
      requiresAuthHeaders: false,
      filename: `animation-${exportRecord.id}.${exportRecord.format.toLowerCase()}`,
    };
  }

  return {
    url: await getDownloadFileSignedURLFromS3({
      s3Key: exportRecord.outputS3Key,
    }),
    requiresAuthHeaders: false,
  };
};

const deleteHtmlAnimationInputSchema = z.object({
  animationId: z.string().nonempty(),
});

export const deleteHtmlAnimation: DeleteHtmlAnimation<
  z.infer<typeof deleteHtmlAnimationInputSchema>,
  string
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }

  const { animationId } = ensureArgsSchemaOrThrowHttpError(
    deleteHtmlAnimationInputSchema,
    rawArgs,
  );
  const animation = await context.entities.HtmlAnimation.findFirst({
    where: {
      id: animationId,
      userId: context.user.id,
    },
    include: {
      exports: {
        where: {
          outputS3Key: { not: null },
        },
        select: {
          outputS3Key: true,
        },
      },
    },
  });

  if (!animation) {
    throw new HttpError(404, "Animation not found");
  }

  await Promise.all(
    animation.exports.map((exportRecord) =>
      exportRecord.outputS3Key
        ? deleteAnimationExport(exportRecord.outputS3Key)
        : Promise.resolve(),
    ),
  );
  await context.entities.HtmlAnimation.delete({
    where: {
      id: animation.id,
    },
  });

  return animation.id;
};
//#endregion

type StudioEntities = Pick<
  {
    HtmlAnimation: Pick<
      typeof prisma.htmlAnimation,
      "count" | "create" | "findUnique" | "findFirst"
    >;
    AnimationExport: Pick<
      typeof prisma.animationExport,
      "count" | "create" | "findUniqueOrThrow" | "update"
    >;
    User: Pick<typeof prisma.user, "findUniqueOrThrow">;
  },
  "HtmlAnimation" | "AnimationExport" | "User"
>;

async function createOwnedExport({
  args,
  userId,
  entities,
  retryOfId,
}: {
  args: {
    animationId: string;
    format: ExportFormat;
    resolution: ExportResolution;
    fps: ExportFps;
    loops: number;
  };
  userId: string;
  entities: StudioEntities;
  retryOfId: string | null;
}) {
  const animation = await entities.HtmlAnimation.findFirst({
    where: {
      id: args.animationId,
      userId,
      status: "SUCCEEDED",
    },
  });
  if (!animation) {
    throw new HttpError(404, "Animation not found");
  }

  if (animation.durationSeconds * args.loops > MAX_EXPORT_DURATION_SECONDS) {
    throw new HttpError(400, "Export exceeds the 60 second limit");
  }

  const activeCount = await entities.AnimationExport.count({
    where: { userId, status: { in: ACTIVE_EXPORT_STATUSES } },
  });
  if (activeCount >= MAX_ACTIVE_EXPORTS_PER_USER) {
    throw new HttpError(409, "Export queue limit reached");
  }

  const user = await entities.User.findUniqueOrThrow({ where: { id: userId } });
  const subscribed = isUserSubscribed(user);
  if (!subscribed) {
    const reserved = await prisma.user.updateMany({
      where: { id: userId, credits: { gte: 1 } },
      data: { credits: { decrement: 1 } },
    });
    if (reserved.count === 0) {
      throw new HttpError(402, "No export credits remaining");
    }
  }

  const dimensions =
    CANVAS_DIMENSIONS[animation.aspectRatio as AspectRatio][args.resolution];
  const exportRecord = await entities.AnimationExport.create({
    data: {
      userId,
      animationId: animation.id,
      format: args.format,
      resolution: args.resolution,
      width: dimensions.width,
      height: dimensions.height,
      fps: args.fps,
      loops: args.loops,
      status: "QUEUED",
      stage: "QUEUED",
      progress: 0,
      creditReserved: !subscribed,
      retryOfId,
    },
  });

  try {
    await renderAnimationExportJob.submit({ exportId: exportRecord.id });
  } catch (error) {
    const failedRecord = await entities.AnimationExport.update({
      where: { id: exportRecord.id },
      data: {
        status: "FAILED",
        stage: "FAILED",
        errorMessage: getErrorMessage(error).slice(0, 500),
        completedAt: new Date(),
      },
    });
    await refundExportCredit(exportRecord.id, userId);
    return failedRecord;
  }

  return entities.AnimationExport.findUniqueOrThrow({
    where: { id: exportRecord.id },
  });
}

async function ensureDailyAttemptAvailable(
  userId: string,
  entities: Pick<StudioEntities, "HtmlAnimation">,
) {
  const attempts = await entities.HtmlAnimation.count({
    where: { userId, createdAt: { gte: getUtcDayStart() } },
  });
  if (attempts >= DAILY_SUBSCRIBED_ATTEMPT_LIMIT) {
    throw new HttpError(429, "Daily animation attempt limit reached");
  }
}

async function refundUserCredit(userId: string) {
  await prisma.user.updateMany({
    where: { id: userId },
    data: { credits: { increment: 1 } },
  });
}

async function failAnimationAndRefund(
  animationId: string,
  userId: string,
  errorMessage: string,
) {
  await prisma.$transaction(async (tx) => {
    const updated = await tx.htmlAnimation.updateMany({
      where: {
        id: animationId,
        userId,
        creditReserved: true,
        creditRefunded: false,
      },
      data: {
        status: "FAILED",
        error: errorMessage,
        creditRefunded: true,
      },
    });
    if (updated.count === 1) {
      await tx.user.updateMany({
        where: { id: userId },
        data: { credits: { increment: 1 } },
      });
    } else {
      await tx.htmlAnimation.updateMany({
        where: { id: animationId, userId, status: "PENDING" },
        data: { status: "FAILED", error: errorMessage },
      });
    }
  });
}

async function refundExportCredit(exportId: string, userId: string) {
  await prisma.$transaction(async (tx) => {
    const updated = await tx.animationExport.updateMany({
      where: {
        id: exportId,
        userId,
        creditReserved: true,
        creditRefunded: false,
      },
      data: { creditRefunded: true },
    });
    if (updated.count === 1) {
      await tx.user.updateMany({
        where: { id: userId },
        data: { credits: { increment: 1 } },
      });
    }
  });
}

function getUtcDayStart(): Date {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

function isUserSubscribed(user: Pick<User, "subscriptionStatus">): boolean {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

function isPrismaUniqueConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toHtmlAnimationDTO(animation: HtmlAnimation): HtmlAnimationDTO {
  const motionBrief =
    animation.status === "SUCCEEDED"
      ? motionBriefSchema.parse(animation.motionBrief)
      : emptyMotionBrief;
  return {
    id: animation.id,
    createdAt: animation.createdAt,
    updatedAt: animation.updatedAt,
    originalPrompt: animation.originalPrompt,
    optimizedPrompt: animation.optimizedPrompt,
    motionBrief,
    title: animation.title,
    summary: animation.summary,
    category: animation.category as AnimationCategory,
    aspectRatio: animation.aspectRatio as AspectRatio,
    durationSeconds: animation.durationSeconds,
    loop: animation.loop,
    width: animation.width,
    height: animation.height,
    bodyHtml: animation.bodyHtml,
    css: animation.css,
    javascript: animation.javascript,
    accessibilityNotes: animation.accessibilityNotes,
    modelProvider: animation.modelProvider,
    modelName: animation.modelName,
    promptTokens: animation.promptTokens,
    completionTokens: animation.completionTokens,
    status: animation.status as HtmlAnimationDTO["status"],
    requestKey: animation.requestKey,
    creditReserved: animation.creditReserved,
    creditRefunded: animation.creditRefunded,
    error: animation.error,
  };
}

const emptyMotionBrief: MotionBrief = {
  goal: "Awaiting generation",
  audience: "Not available yet",
  visualMetaphor: "Not available yet",
  sceneTimeline: [
    "The prompt is being interpreted.",
    "The motion scene is being composed.",
    "The result will appear after generation.",
  ],
  colorPalette: ["#0f172a", "#e2e8f0"],
  typographyNotes: "Not available yet.",
} as const;

function toAnimationExportDTO(exportRecord: {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  animationId: string;
  format: string;
  resolution: string;
  width: number;
  height: number;
  fps: number;
  loops: number;
  status: string;
  stage: string;
  progress: number;
  errorMessage: string | null;
  outputS3Key: string | null;
  fileSizeBytes: number | null;
  startedAt: Date | null;
  completedAt: Date | null;
  creditReserved: boolean;
  creditRefunded: boolean;
  retryOfId: string | null;
}): AnimationExportDTO {
  return {
    ...exportRecord,
    format: exportRecord.format as ExportFormat,
    resolution: exportRecord.resolution as ExportResolution,
    fps: exportRecord.fps as ExportFps,
    status: exportRecord.status as AnimationExportDTO["status"],
  };
}
