import type { PrismaPromise } from "@prisma/client";
import type { HtmlAnimation, User } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import type {
  GenerateHtmlAnimation,
  GetHtmlAnimations,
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
//#endregion
