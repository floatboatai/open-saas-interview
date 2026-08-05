/**
 * Core type definitions for the prompt optimizer.
 *
 * The optimizer scores a prompt along five independent dimensions and applies
 * zero or more rewrite strategies to lift the weakest dimensions. All public
 * types are intentionally narrow so they are easy to serialize as JSON for CLI
 * output and future API consumption.
 */

/** The five scoring dimensions, kept in fixed order for stable UI rendering. */
export type DimensionId =
  | "role"
  | "task"
  | "format"
  | "constraints"
  | "risk";

/** Human-readable labels matching `DimensionId`. */
export const DIMENSION_LABELS: Record<DimensionId, string> = {
  role: "Role / Persona Clarity",
  task: "Task Specificity",
  format: "Output Format Definition",
  constraints: "Constraint Completeness",
  risk: "Ambiguity / Risk Inverse",
};

/** Each dimension produces a 0..1 score plus a list of human-readable evidence. */
export interface DimensionScore {
  id: DimensionId;
  label: string;
  /** 0..1 — higher is better. */
  score: number;
  /** Relative weight when computing the overall score. */
  weight: number;
  /** Concrete observations from the rule checks (matched phrases, counts, etc.). */
  evidence: string[];
}

/** The aggregate scoring result for one prompt. */
export interface PromptScore {
  dimensions: DimensionScore[];
  /** Weighted average across dimensions, also in 0..1. */
  overall: number;
  /** True when overall < 0.6, which we treat as "rewrite recommended". */
  needsRewrite: boolean;
}

/** The four rewrite strategies we currently implement. */
export type StrategyId = "addRole" | "addFormat" | "addConstraints" | "addFewShot";

export const STRATEGY_LABELS: Record<StrategyId, string> = {
  addRole: "Add Role / Persona",
  addFormat: "Add Output Format",
  addConstraints: "Add Negative Constraints",
  addFewShot: "Add Few-shot Example",
};

/** Describes one rewrite that was attempted (whether or not it changed anything). */
export interface RewriteOp {
  strategy: StrategyId;
  /** True if the strategy modified the prompt. */
  applied: boolean;
  /** Short human reason — shown in the CLI `--explain` output. */
  reason?: string;
  /** The substring that triggered the strategy (for explain-mode). */
  trigger?: string;
}

/** Full result returned by `optimizePrompt()`. */
export interface OptimizeResult {
  original: string;
  optimized: string;
  before: PromptScore;
  after: PromptScore;
  /** List of strategies that fired, in application order. */
  ops: RewriteOp[];
  /** Compact +/- diff summary for the CLI `--compare` view. */
  diff: string;
}

/** A single rule check: returns a 0..1 score contribution plus optional evidence. */
export interface RuleHit {
  /** 0..1 — the rule's contribution to its dimension. */
  score: number;
  /** A short observation, e.g. "matched: 'You are a senior engineer'". */
  evidence?: string;
}