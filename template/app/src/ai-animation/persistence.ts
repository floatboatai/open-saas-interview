import {
  creditDecrementUpdateArgs,
  type CreditChargeDecision,
} from "../payment/credits";

export interface AnimationPersistenceInput {
  userId: string;
  prompt: string;
  html: string;
}

/**
 * Builds every argument object the generate action commits, so the action is
 * left with nothing but the mapping onto `prisma.$transaction`.
 *
 * The create arguments carry exactly `user`, `prompt` and `html`: `id`,
 * `createdAt` and `userId` are supplied by Prisma and must not appear here.
 * The decrement fragment comes from the payment domain's builder and is
 * omitted entirely unless the decision says to charge.
 */
export function animationPersistencePlan(
  { userId, prompt, html }: AnimationPersistenceInput,
  decision: CreditChargeDecision,
) {
  return {
    createAnimation: {
      data: {
        user: { connect: { id: userId } },
        prompt,
        html,
      },
    },
    creditDecrement:
      decision.kind === "charge" ? creditDecrementUpdateArgs(userId) : null,
  };
}
