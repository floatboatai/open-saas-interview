import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CreditChargeDecision } from "../payment/credits";
import { animationPersistencePlan } from "./persistence";
import { htmlDocumentArb, NUM_RUNS, SEED } from "./testFixtures";

/**
 * The persistence plan decides *what* the action writes. Its two obligations
 * are structural, so they are checked as invariants over arbitrary inputs:
 * the created row carries exactly the columns the design fixes, and a credit
 * decrement appears if and only if the gating decision said "charge".
 *
 * Mutation check (performed manually, round 1):
 *   - `decision.kind === "charge"` -> `decision.kind !== "insufficient"` ->
 *     the "exempt users are not charged" row goes red.
 *   - adding a stray column to `createAnimation.data` -> the "writes exactly
 *     the fixed column set" property goes red.
 *   Both restored afterwards.
 */
const DECISIONS: CreditChargeDecision[] = [
  { kind: "exempt" },
  { kind: "charge" },
  { kind: "insufficient" },
];

const decisionArb = fc.constantFrom(...DECISIONS);
const inputArb = fc.record({
  userId: fc.string({ minLength: 1 }),
  prompt: fc.string(),
  html: htmlDocumentArb,
});

describe("animationPersistencePlan", () => {
  it("writes exactly the fixed column set, connected to the owner", () => {
    fc.assert(
      fc.property(inputArb, decisionArb, (input, decision) => {
        const { createAnimation } = animationPersistencePlan(input, decision);
        expect(Object.keys(createAnimation.data).sort()).toEqual([
          "html",
          "prompt",
          "user",
        ]);
        expect(createAnimation.data.user).toEqual({
          connect: { id: input.userId },
        });
        expect(createAnimation.data.prompt).toBe(input.prompt);
        expect(createAnimation.data.html).toBe(input.html);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("stores the generated HTML verbatim, with no preview wrapping", () => {
    fc.assert(
      fc.property(inputArb, decisionArb, (input, decision) => {
        const { createAnimation } = animationPersistencePlan(input, decision);
        expect(createAnimation.data.html).not.toContain(
          "Content-Security-Policy",
        );
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  const decrementCases: {
    label: string;
    decision: CreditChargeDecision;
    decrements: boolean;
  }[] = [
    {
      label: "exempt users are not charged",
      decision: { kind: "exempt" },
      decrements: false,
    },
    {
      label: "charged users are charged once",
      decision: { kind: "charge" },
      decrements: true,
    },
    {
      label: "users with no credits are not charged",
      decision: { kind: "insufficient" },
      decrements: false,
    },
  ];

  it.each(decrementCases)("$label", ({ decision, decrements }) => {
    const plan = animationPersistencePlan(
      { userId: "user-1", prompt: "p", html: "<html></html>" },
      decision,
    );
    if (decrements) {
      expect(plan.creditDecrement).toEqual({
        where: { id: "user-1" },
        data: { credits: { decrement: 1 } },
      });
    } else {
      expect(plan.creditDecrement).toBeNull();
    }
  });

  it("plans a decrement if and only if the decision was to charge", () => {
    fc.assert(
      fc.property(inputArb, decisionArb, (input, decision) => {
        const plan = animationPersistencePlan(input, decision);
        expect(plan.creditDecrement !== null).toBe(decision.kind === "charge");
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });
});
