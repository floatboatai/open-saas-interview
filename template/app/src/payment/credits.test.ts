import { describe, expect, it } from "vitest";
import {
  creditDecrementUpdateArgs,
  decideCreditCharge,
  type CreditChargeDecision,
  type CreditGatingUser,
} from "./credits";
import { SubscriptionStatus } from "./plans";

/**
 * `decideCreditCharge` is a multi-factor guard (subscription status x credit
 * balance), so this suite is a full transition table over both dimensions.
 *
 * The grid is *derived* from the two dimension declarations below rather than
 * hand written, and the expected outcome for each cell is authored as data
 * (`EXPECTED`) rather than recomputed by a copy of the implementation.
 *
 * Coverage of the status dimension is enforced against the real
 * `SubscriptionStatus` enum, so adding a status to `plans.ts` without deciding
 * its credit-gating behaviour fails this suite instead of silently defaulting.
 *
 * Mutation check (performed manually, round 1):
 *   - `user.credits > 0` -> `user.credits >= 0` -> the `past_due` / `deleted` /
 *     `null` rows at 0 credits go red.
 *   - dropping `SubscriptionStatus.CancelAtPeriodEnd` from `isUserSubscribed`
 *     -> every `cancel_at_period_end` row goes red.
 *   - `decrement: 1` -> `decrement: 0` in `creditDecrementUpdateArgs` -> the
 *     "decrements by exactly one" row goes red.
 *   All restored afterwards.
 */

type CreditBucket = "empty" | "positive";

/** Credit balances, chosen around the zero boundary. */
const CREDIT_VALUES: Record<CreditBucket, number[]> = {
  empty: [-1, 0],
  positive: [1, 2, 1000],
};

/** Subscription statuses, including the "no subscription row at all" case. */
const STATUS_VALUES: (string | null)[] = [
  ...Object.values(SubscriptionStatus),
  null,
  "an_unrecognised_status",
];

/** The decision each (status, credit bucket) cell must produce. */
const EXPECTED: Record<
  string,
  Record<CreditBucket, CreditChargeDecision["kind"]>
> = {
  [SubscriptionStatus.Active]: { empty: "exempt", positive: "exempt" },
  [SubscriptionStatus.CancelAtPeriodEnd]: {
    empty: "exempt",
    positive: "exempt",
  },
  [SubscriptionStatus.PastDue]: {
    empty: "insufficient",
    positive: "charge",
  },
  [SubscriptionStatus.Deleted]: {
    empty: "insufficient",
    positive: "charge",
  },
  null: { empty: "insufficient", positive: "charge" },
  an_unrecognised_status: { empty: "insufficient", positive: "charge" },
};

const grid = STATUS_VALUES.flatMap((subscriptionStatus) =>
  (Object.keys(CREDIT_VALUES) as CreditBucket[]).flatMap((bucket) =>
    CREDIT_VALUES[bucket].map((credits) => ({
      subscriptionStatus,
      credits,
      bucket,
      expected: EXPECTED[String(subscriptionStatus)][bucket],
    })),
  ),
);

describe("decideCreditCharge", () => {
  it("has an expectation declared for every known subscription status", () => {
    for (const status of Object.values(SubscriptionStatus)) {
      expect(EXPECTED).toHaveProperty(status);
    }
    expect(Object.keys(EXPECTED)).toHaveLength(
      Object.values(SubscriptionStatus).length + 2,
    );
  });

  it.each(grid)(
    "is $expected for status $subscriptionStatus with $credits credits",
    ({ subscriptionStatus, credits, expected }) => {
      const user: CreditGatingUser = { subscriptionStatus, credits };
      expect(decideCreditCharge(user).kind).toBe(expected);
    },
  );

  it("never throws, whatever the gating inputs are", () => {
    for (const { subscriptionStatus, credits } of grid) {
      expect(() =>
        decideCreditCharge({ subscriptionStatus, credits }),
      ).not.toThrow();
    }
  });
});

describe("creditDecrementUpdateArgs", () => {
  it("targets exactly the given user", () => {
    expect(creditDecrementUpdateArgs("user-123").where).toEqual({
      id: "user-123",
    });
  });

  it("decrements by exactly one and touches no other column", () => {
    const args = creditDecrementUpdateArgs("user-123");
    expect(args.data).toEqual({ credits: { decrement: 1 } });
    expect(Object.keys(args)).toEqual(["where", "data"]);
  });
});
