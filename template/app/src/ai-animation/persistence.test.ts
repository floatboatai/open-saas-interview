import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CreditChargeDecision } from "../payment/credits";
import { animationPersistencePlan } from "./persistence";
import {
  COMPLETION_GROUPS,
  NUM_RUNS,
  preservesAbsenceOfCsp,
  SEED,
} from "./testFixtures";

/**
 * The persistence plan decides *what* the action writes. Its two obligations
 * are structural, so they are checked as invariants over arbitrary inputs:
 * the created row carries exactly the columns the design fixes, and a credit
 * decrement appears if and only if the gating decision said "charge".
 *
 * The `html` generator is the *widest* completion corpus rather than the
 * well-formed-document one, because the interesting persistence input is the
 * completion that already carries a CSP meta of its own: the plan has to store
 * it verbatim, which is exactly what an unconditional "no CSP in the stored
 * html" assertion would wrongly flag.
 *
 * Mutation check: injected into `persistence.ts`, one defect at a time, by
 * `prompt/output/unit-suite-mutation-proof.sh` (log: same name, `.log`), which
 * restores the file and re-verifies green after each injection.
 */
const DECISIONS: CreditChargeDecision[] = [
  { kind: "exempt" },
  { kind: "charge" },
  { kind: "insufficient" },
];

/** A completion that already carries the preview CSP, kept as an explicit row. */
const HTML_WITH_OWN_CSP =
  '<!DOCTYPE html>\n<html><head><meta http-equiv="Content-Security-Policy" ' +
  "content=\"default-src 'none'\"></head><body><p>hi</p></body></html>";

const decisionArb = fc.constantFrom(...DECISIONS);
const inputArb = fc.record({
  userId: fc.string({ minLength: 1 }),
  prompt: fc.string(),
  html: fc.oneof(
    ...COMPLETION_GROUPS.map((group) => fc.constantFrom(...group)),
  ),
});

describe("oracle positive controls", () => {
  it("the CSP-absence oracle rejects an output that gained CSP text", () => {
    expect(preservesAbsenceOfCsp("<html></html>", "<html></html>")).toBe(true);
    expect(
      preservesAbsenceOfCsp(
        "<html></html>",
        '<html><meta http-equiv="Content-Security-Policy"></html>',
      ),
    ).toBe(false);
  });

  it("the CSP-absence oracle tolerates an input that already had CSP text", () => {
    expect(preservesAbsenceOfCsp(HTML_WITH_OWN_CSP, HTML_WITH_OWN_CSP)).toBe(
      true,
    );
  });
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

  it("never adds preview wrapping of its own (C-31, persistence side)", () => {
    fc.assert(
      fc.property(inputArb, decisionArb, (input, decision) => {
        const { createAnimation } = animationPersistencePlan(input, decision);
        expect(
          preservesAbsenceOfCsp(input.html, createAnimation.data.html),
        ).toBe(true);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("stores a completion that already carries a CSP meta verbatim", () => {
    const { createAnimation } = animationPersistencePlan(
      { userId: "user-1", prompt: "p", html: HTML_WITH_OWN_CSP },
      { kind: "charge" },
    );
    expect(createAnimation.data.html).toBe(HTML_WITH_OWN_CSP);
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
