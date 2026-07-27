import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ownedAnimationsQueryArgs } from "./ownership";
import { NUM_RUNS, SEED } from "./testFixtures";

/**
 * The ownership filter is the only thing standing between one user's history
 * and another's, so it is checked as an invariant over arbitrary ids rather
 * than with a couple of examples.
 *
 * Mutation check (performed manually, round 1):
 *   - dropping `userId` from the `where` clause -> the "scopes to exactly the
 *     owner" property goes red with a shrunk counterexample.
 *   - `"desc"` -> `"asc"` -> the "newest first" property goes red.
 *   Both restored afterwards.
 */
describe("ownedAnimationsQueryArgs", () => {
  it("scopes to exactly the owner and constrains nothing else", () => {
    fc.assert(
      fc.property(fc.string(), (userId) => {
        expect(ownedAnimationsQueryArgs(userId).where).toEqual({ userId });
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("always orders newest first", () => {
    fc.assert(
      fc.property(fc.string(), (userId) => {
        expect(ownedAnimationsQueryArgs(userId).orderBy).toEqual({
          createdAt: "desc",
        });
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("passes no other Prisma option", () => {
    fc.assert(
      fc.property(fc.string(), (userId) => {
        expect(Object.keys(ownedAnimationsQueryArgs(userId)).sort()).toEqual([
          "orderBy",
          "where",
        ]);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it("never leaks one user's id into another user's filter", () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (a, b) => {
        fc.pre(a !== b);
        expect(ownedAnimationsQueryArgs(a).where.userId).not.toBe(
          ownedAnimationsQueryArgs(b).where.userId,
        );
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });
});
