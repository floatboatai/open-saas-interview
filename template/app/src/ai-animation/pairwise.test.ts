import { describe, expect, it } from "vitest";
import { pairwiseRows } from "./testCovering";

/**
 * The covering-array generator is itself test scaffolding, so it gets its own
 * oracle: a suite built on a generator that quietly drops combinations would
 * report coverage it does not have.
 */
describe("pairwiseRows", () => {
  const allPairs = (levels: readonly number[]): Set<string> => {
    const pairs = new Set<string>();
    for (let i = 0; i < levels.length; i += 1) {
      for (let j = i + 1; j < levels.length; j += 1) {
        for (let a = 0; a < levels[i]; a += 1) {
          for (let b = 0; b < levels[j]; b += 1) {
            pairs.add(`${i}:${a}|${j}:${b}`);
          }
        }
      }
    }
    return pairs;
  };

  const covered = (rows: readonly (readonly number[])[]): Set<string> => {
    const seen = new Set<string>();
    for (const row of rows) {
      for (let i = 0; i < row.length; i += 1) {
        for (let j = i + 1; j < row.length; j += 1) {
          seen.add(`${i}:${row[i]}|${j}:${row[j]}`);
        }
      }
    }
    return seen;
  };

  const SHAPES: readonly number[][] = [
    [2, 2],
    [3, 2, 4],
    [6, 3, 2, 2],
    [4, 4, 4, 4, 4],
  ];

  for (const levels of SHAPES) {
    it(`covers every pair for levels ${levels.join("x")}`, () => {
      const factors = levels.map((count) =>
        Array.from({ length: count }, (_unused, index) => index),
      );
      const rows = pairwiseRows(factors);
      const seen = covered(rows);
      for (const pair of allPairs(levels)) {
        expect(seen.has(pair)).toBe(true);
      }
      // Cheaper than the full Cartesian product, which is the point.
      expect(rows.length).toBeLessThan(
        levels.reduce((product, count) => product * count, 1) + 1,
      );
    });
  }

  it("is deterministic across calls", () => {
    const factors = [
      [0, 1, 2],
      [0, 1],
      [0, 1, 2, 3],
    ];
    expect(pairwiseRows(factors)).toEqual(pairwiseRows(factors));
  });
});
