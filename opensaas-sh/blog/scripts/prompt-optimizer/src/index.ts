/**
 * Public entry point for the prompt optimizer library.
 *
 * Consumers should import from "./index.ts" (or the compiled `dist/`) rather
 * than reaching into internal modules. This makes future refactors safer.
 */

export { optimizePrompt } from "./optimizer.js";
export type { OptimizeOptions } from "./optimizer.js";

export { scorePrompt, REWRITE_THRESHOLD, formatScore } from "./scorer.js";
export type { ScoreOptions } from "./scorer.js";

export {
  addRole,
  addFormat,
  addConstraints,
  addFewShot,
  STRATEGIES,
} from "./rewriter.js";
export type { Strategy, StrategyContext, RewriteResult } from "./rewriter.js";

export { DIMENSIONS, DEFAULT_WEIGHTS, describeDimension } from "./rules.js";
export type { DimensionRule, Rule } from "./rules.js";

export type {
  DimensionId,
  DimensionScore,
  PromptScore,
  StrategyId,
  RewriteOp,
  OptimizeResult,
  RuleHit,
} from "./types.js";
export { DIMENSION_LABELS, STRATEGY_LABELS } from "./types.js";