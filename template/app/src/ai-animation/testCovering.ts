/**
 * Deterministic pairwise (2-wise) covering arrays for the table-driven suites.
 *
 * A support module for the tests, in the same spirit as `testFixtures.ts`: the
 * guard predicates in this feature take three to five independent factors, and
 * the full Cartesian product is both large and mostly redundant, while picking
 * rows by hand quietly loses combinations as factors are added. Every pair of
 * levels appears in at least one returned row, and the result depends on
 * nothing but the input, so a failure always reproduces.
 *
 * `pairwise.test.ts` checks that claim against an independent oracle.
 */

/**
 * @param factors one array of levels per factor.
 * @returns rows of level *indices*, one entry per factor.
 */
export function pairwiseRows(
  factors: readonly (readonly unknown[])[],
): number[][] {
  const uncovered = new Set<string>();
  const key = (i: number, a: number, j: number, b: number): string =>
    i < j ? `${i}:${a}|${j}:${b}` : `${j}:${b}|${i}:${a}`;

  for (let i = 0; i < factors.length; i += 1) {
    for (let j = i + 1; j < factors.length; j += 1) {
      for (let a = 0; a < factors[i].length; a += 1) {
        for (let b = 0; b < factors[j].length; b += 1) {
          uncovered.add(key(i, a, j, b));
        }
      }
    }
  }

  const rows: number[][] = [];
  while (uncovered.size > 0) {
    // Seeding each row from a still-uncovered pair guarantees progress: a
    // purely greedy row could cover nothing new and loop forever.
    const seed = uncovered.values().next().value;
    if (seed === undefined) {
      break;
    }
    const [left, right] = seed.split("|");
    const [seedFactorA, seedLevelA] = left.split(":").map(Number);
    const [seedFactorB, seedLevelB] = right.split(":").map(Number);

    const row: number[] = new Array<number>(factors.length).fill(-1);
    row[seedFactorA] = seedLevelA;
    row[seedFactorB] = seedLevelB;

    for (let i = 0; i < factors.length; i += 1) {
      if (row[i] !== -1) {
        continue;
      }
      let bestLevel = 0;
      let bestScore = -1;
      for (let a = 0; a < factors[i].length; a += 1) {
        let score = 0;
        for (let j = 0; j < factors.length; j += 1) {
          if (j === i || row[j] === -1) {
            continue;
          }
          if (uncovered.has(key(i, a, j, row[j]))) {
            score += 1;
          }
        }
        if (score > bestScore) {
          bestScore = score;
          bestLevel = a;
        }
      }
      row[i] = bestLevel;
    }

    for (let i = 0; i < factors.length; i += 1) {
      for (let j = i + 1; j < factors.length; j += 1) {
        uncovered.delete(key(i, row[i], j, row[j]));
      }
    }
    rows.push(row);
  }

  return rows;
}
