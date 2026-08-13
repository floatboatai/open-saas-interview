import type { User } from "wasp/entities";
import { SubscriptionStatus } from "./plans";

// A user counts as "subscribed" while their subscription is active or when it
// has been scheduled for cancellation but hasn't actually lapsed yet.
// Shared by every AI feature that spends credits (see demo-ai-app and animation).
export function isUserSubscribed(user: User) {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}
