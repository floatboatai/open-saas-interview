import { PrismaClient } from "@prisma/client";
import { User } from "wasp/entities";

export interface ReserveCreditsArgs {
  userId: User["id"];
  amount: number;
  prismaUserDelegate: PrismaClient["user"];
}

export interface RefundCreditsArgs {
  userId: User["id"];
  amount: number;
  prismaUserDelegate: PrismaClient["user"];
}

/**
 * Atomically takes `amount` credits off a user's balance, up front.
 *
 * The balance check and the decrement happen in a single statement:
 *
 *     UPDATE "User" SET credits = credits - $amount
 *     WHERE id = $userId AND credits >= $amount
 *
 * so there is no window between "check" and "act" for a concurrent request to
 * slip through. Success is decided by the number of affected rows, never by a
 * value we read earlier: a balance read before the update would already be
 * stale by the time the update runs.
 *
 * Returns `false` when the user does not have enough credits, which also covers
 * the case where a concurrent request got there first.
 */
export async function tryReserveCredits({
  userId,
  amount,
  prismaUserDelegate,
}: ReserveCreditsArgs): Promise<boolean> {
  const { count } = await prismaUserDelegate.updateMany({
    where: {
      id: userId,
      credits: { gte: amount },
    },
    data: {
      credits: { decrement: amount },
    },
  });

  return count > 0;
}

/**
 * Gives reserved credits back after the paid operation failed, so that a failed
 * request never costs the user anything.
 *
 * This is a compensating action, not a rollback: the reservation was already
 * committed, because the AI call happens outside of any database transaction
 * and we cannot hold one open across a multi-second HTTP request.
 *
 * If the process dies between the failed call and this refund, the user is left
 * short by `amount`. That is the deliberate trade-off for bounding the damage
 * an abusive client can do; see the PR description for the alternatives.
 */
export async function refundCredits({
  userId,
  amount,
  prismaUserDelegate,
}: RefundCreditsArgs): Promise<void> {
  await prismaUserDelegate.update({
    where: { id: userId },
    data: {
      credits: { increment: amount },
    },
  });
}
