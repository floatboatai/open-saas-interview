/**
 * The orchestrator. Glues scoring + rewriting together and returns a single
 * `OptimizeResult` describing the before/after delta.
 */

import { scorePrompt } from "./scorer.js";
import { STRATEGIES, type StrategyContext } from "./rewriter.js";
import { REWRITE_THRESHOLD } from "./scorer.js";
import type {
  DimensionId,
  OptimizeResult,
  RewriteOp,
  StrategyId,
} from "./types.js";

export interface OptimizeOptions {
  /**
   * If true, ALWAYS run every strategy regardless of score.
   * Useful for demos / baseline reports. Default: false (only weak dimensions trigger).
   */
  forceAll?: boolean;
}

/** Compute a line-based unified-ish diff between two strings (compact, +/- only). */
function simpleDiff(before: string, after: string): string {
  if (before === after) return "(no changes)";
  const bLines = before.split(/\r?\n/);
  const aLines = after.split(/\r?\n/);
  const max = Math.max(bLines.length, aLines.length);
  const out: string[] = [];
  for (let i = 0; i < max; i++) {
    const b = bLines[i];
    const a = aLines[i];
    if (b === undefined) out.push(`+ ${a}`);
    else if (a === undefined) out.push(`- ${b}`);
    else if (b !== a) {
      out.push(`- ${b}`);
      out.push(`+ ${a}`);
    } else {
      out.push(`  ${b}`);
    }
  }
  return out.join("\n");
}

/** Identify which dimensions are "weak" (below threshold) for the given score. */
function weakDimensions(
  score: ReturnType<typeof scorePrompt>,
): Set<DimensionId> {
  const weak = new Set<DimensionId>();
  for (const d of score.dimensions) {
    if (d.score < REWRITE_THRESHOLD) weak.add(d.id);
  }
  return weak;
}

/**
 * Run the full optimization pipeline.
 *
 *  1. score the original prompt
 *  2. decide which strategies to fire (based on weak dimensions)
 *  3. apply them in order
 *  4. score the new prompt
 *  5. return a structured result with diff + ops
 */
export function optimizePrompt(
  prompt: string,
  options: OptimizeOptions = {},
): OptimizeResult {
  if (!prompt || !prompt.trim()) {
    throw new Error("Cannot optimize an empty prompt.");
  }

  const before = scorePrompt(prompt);

  // Build the rewrite context once.
  const evidence: Record<DimensionId, string[]> = {
    role: [],
    task: [],
    format: [],
    constraints: [],
    risk: [],
  };
  for (const d of before.dimensions) evidence[d.id] = d.evidence;

  const weak = weakDimensions(before);
  const ctx: StrategyContext = {
    prompt,
    weakDimensions: weak,
    dimensionEvidence: evidence,
  };

  const ops: RewriteOp[] = [];
  let current = prompt;

  for (const { id, fn } of STRATEGIES) {
    // Skip a strategy unless we either (a) flag it weak, or (b) forceAll is on.
    const shouldRun = options.forceAll || weak.has(dimensionForStrategy(id));
    if (!shouldRun) {
      ops.push({
        strategy: id,
        applied: false,
        reason: `dimension "${dimensionForStrategy(id)}" not weak`,
      });
      continue;
    }
    const res = fn({ ...ctx, prompt: current });
    ops.push(res.op);
    if (res.applied) {
      current = res.prompt;
    }
  }

  const after = scorePrompt(current);

  return {
    original: prompt,
    optimized: current,
    before,
    after,
    ops,
    diff: simpleDiff(prompt, current),
  };
}

/** Map a strategy id to the dimension it targets. */
function dimensionForStrategy(id: StrategyId): DimensionId {
  switch (id) {
    case "addRole":
      return "role";
    case "addFormat":
      return "format";
    case "addConstraints":
      return "constraints";
    case "addFewShot":
      return "task";
  }
}