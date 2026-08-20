import type { User } from "wasp/entities";
import { SubscriptionStatus } from "../payment/plans";
import { RATE_LIMITS } from "./constants";

export function isUserSubscribed(user: User): boolean {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

export function getRateLimitMax(user: User): number {
  return isUserSubscribed(user)
    ? RATE_LIMITS.subscribedUserPerMinute
    : RATE_LIMITS.freeUserPerMinute;
}

export function assertUserHasQuota(user: User): void {
  if (isUserSubscribed(user)) {
    return;
  }

  if (user.credits <= 0) {
    throw new Error("User has no subscription and is out of credits");
  }
}

export function getCreditsCost(user: User): number {
  return isUserSubscribed(user) ? 0 : 1;
}
