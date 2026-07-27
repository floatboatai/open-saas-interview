import type { User } from "wasp/entities";
import { isUserSubscribed } from "./plans";

/** The user fields the credit decision looks at. */
export type CreditGatingUser = Pick<User, "subscriptionStatus" | "credits">;

/**
 * - `exempt`: subscribed, so nothing is charged.
 * - `charge`: not subscribed but has credits left, so one credit is spent.
 * - `insufficient`: not subscribed and out of credits.
 */
export type CreditChargeDecision = {
  kind: "exempt" | "charge" | "insufficient";
};

/**
 * The only credit-gating decision in the app. Deliberately pure: it neither
 * imports the Wasp server runtime nor throws. Translating `insufficient` into
 * an HTTP 402 is the calling action's job.
 */
export function decideCreditCharge(
  user: CreditGatingUser,
): CreditChargeDecision {
  if (isUserSubscribed(user)) {
    return { kind: "exempt" };
  }
  if (user.credits > 0) {
    return { kind: "charge" };
  }
  return { kind: "insufficient" };
}

/**
 * Builds the only Prisma `User.update` arguments that spend a credit. Actions
 * must pass this builder's output through instead of inlining the decrement.
 */
export function creditDecrementUpdateArgs(userId: string) {
  return {
    where: { id: userId },
    data: { credits: { decrement: 1 } },
  };
}
