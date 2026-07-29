import type { PrismaPromise } from "@prisma/client";
import type { HtmlAnimation, User } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import { exportAnimationVideoJob } from "wasp/server/jobs";
import type {
  GenerateHtmlAnimation,
  GetHtmlAnimations,
  GetVideoExportTasks,
  RequestVideoExport,
} from "wasp/server/operations";
import { decideCreditCharge } from "../payment/credits";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { requestAnimationCompletion } from "./animationLlm";
import {
  exceedsHtmlByteLimit,
  isHtmlDocument,
  isTruncatedCompletion,
  normalizeForDocumentCheck,
  stripCodeFence,
} from "./htmlDocument";
import {
  generateHtmlAnimationInputSchema,
  type GenerateHtmlAnimationInput,
} from "./inputSchema";
import { ownedAnimationsQueryArgs } from "./ownership";
import { animationPersistencePlan } from "./persistence";
import {
  decideExportAdmission,
  EXPORT_REJECTION,
  EXPORT_REJECTION_MESSAGE,
  EXPORT_REJECTION_STATUS,
  isDuplicateTaskConflict,
} from "./videoExportAdmission";
import { MAX_INFLIGHT_EXPORTS_PER_USER } from "./videoExportConstants";
import {
  requestVideoExportInputSchema,
  type RequestVideoExportInput,
} from "./videoExportInputSchema";
import {
  ownedAnimationArgs,
  ownedExportTaskByAnimationArgs,
  ownedExportTasksQueryArgs,
  ownedExportTaskUpsertArgs,
  ownedInFlightTasksArgs,
  type ExportTaskSummary,
} from "./videoExportOwnership";
import { canRequestExport } from "./videoExportStatus";

//#region Actions
export const generateHtmlAnimation: GenerateHtmlAnimation<
  GenerateHtmlAnimationInput,
  string
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }

  const { prompt } = ensureArgsSchemaOrThrowHttpError(
    generateHtmlAnimationInputSchema,
    rawArgs,
  );

  const completion = await requestAnimationCompletion(prompt);

  if (isTruncatedCompletion(completion.finishReason)) {
    throw new HttpError(
      500,
      "The generated animation was cut off. Try a shorter or simpler prompt.",
    );
  }

  const html = stripCodeFence(completion.content ?? "");

  if (!isHtmlDocument(normalizeForDocumentCheck(html))) {
    throw new HttpError(500, "The model did not return an HTML document");
  }

  if (exceedsHtmlByteLimit(html)) {
    throw new HttpError(
      500,
      "The generated animation is too large. Try a simpler prompt.",
    );
  }

  // Credits are decided only once generation has succeeded, matching
  // `generateGptResponse`: a failed generation neither charges the user nor
  // reports them as out of credits.
  const decision = decideCreditCharge(context.user);
  if (decision.kind === "insufficient") {
    throw new HttpError(402, "User has no subscription and is out of credits");
  }

  const plan = animationPersistencePlan(
    { userId: context.user.id, prompt, html },
    decision,
  );

  const transactions: PrismaPromise<HtmlAnimation | User>[] = [
    context.entities.HtmlAnimation.create(plan.createAnimation),
  ];
  if (plan.creditDecrement !== null) {
    transactions.push(context.entities.User.update(plan.creditDecrement));
  }

  await prisma.$transaction(transactions);

  return html;
};

/**
 * Queues a video export for one of the caller's animations (C-19, C-57, C-64).
 *
 * This handler only validates, writes the task row and posts the job — all
 * rendering happens in the background worker. Both the first export and a
 * manual re-export take the same upsert path, because an (animation, format)
 * pair may have at most one task row; different formats keep separate rows.
 */
export const requestVideoExport: RequestVideoExport<
  RequestVideoExportInput,
  void
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }

  const { animationId, format } = ensureArgsSchemaOrThrowHttpError(
    requestVideoExportInputSchema,
    rawArgs,
  );
  const userId = context.user.id;

  const animation = await context.entities.HtmlAnimation.findFirst(
    ownedAnimationArgs(userId, animationId),
  );
  if (!animation) {
    throw new HttpError(404, "Animation not found");
  }

  const now = new Date();
  const existingTask = await context.entities.VideoExportTask.findFirst(
    ownedExportTaskByAnimationArgs(userId, animationId, format),
  );
  // Staleness is decided here, row by row, rather than as a time comparison in
  // the `where` clause — that would be a second implementation of the same
  // rule. A task that has gone quiet past the staleness window no longer
  // counts against the user's budget.
  const inFlightCandidates = await context.entities.VideoExportTask.findMany(
    ownedInFlightTasksArgs(userId),
  );
  const inFlightCount = inFlightCandidates.filter(
    (task) => !canRequestExport({ task, now }),
  ).length;

  const admission = decideExportAdmission({
    inFlightCount,
    max: MAX_INFLIGHT_EXPORTS_PER_USER,
    existingTask,
    now,
  });
  if (!admission.admit) {
    throw new HttpError(
      EXPORT_REJECTION_STATUS[admission.rejection],
      EXPORT_REJECTION_MESSAGE[admission.rejection],
    );
  }

  let task;
  try {
    task = await context.entities.VideoExportTask.upsert(
      ownedExportTaskUpsertArgs({ userId, animationId, format, now }),
    );
  } catch (error) {
    // The admission check above reads a snapshot, so two requests for the same
    // (animation, format) can both pass it; the composite unique index on
    // (animationId, format) is the final arbiter and the loser gets the same
    // rejection it would have got had it arrived a moment later.
    if (isDuplicateTaskConflict(error)) {
      throw new HttpError(
        EXPORT_REJECTION_STATUS[EXPORT_REJECTION.duplicateInFlight],
        EXPORT_REJECTION_MESSAGE[EXPORT_REJECTION.duplicateInFlight],
      );
    }
    throw error;
  }

  // `runEpoch` travels with the job: by the time a worker picks this up the
  // user may have submitted again, and the fence lets the older run notice
  // that it has been superseded.
  await exportAnimationVideoJob.submit({
    taskId: task.id,
    userId,
    runEpoch: task.runEpoch,
  });
};
//#endregion

//#region Queries
export const getHtmlAnimations: GetHtmlAnimations<
  void,
  HtmlAnimation[]
> = async (_args, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  return context.entities.HtmlAnimation.findMany(
    ownedAnimationsQueryArgs(context.user.id),
  );
};

/**
 * Every export task belonging to the caller (C-18).
 *
 * The explicit `select` keeps the payload to the columns the page renders; the
 * video itself is never a column, so there is nothing here that could grow
 * into one.
 */
export const getVideoExportTasks: GetVideoExportTasks<
  void,
  ExportTaskSummary[]
> = async (_args, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  return context.entities.VideoExportTask.findMany(
    ownedExportTasksQueryArgs(context.user.id),
  );
};
//#endregion
