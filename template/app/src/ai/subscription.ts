import { type User } from "wasp/entities";
import { SubscriptionStatus } from "../payment/plans";

export function isUserSubscribed(user: User) {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}
