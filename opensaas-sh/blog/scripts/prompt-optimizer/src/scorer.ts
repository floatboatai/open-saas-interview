/**
 * Scoring engine — turns a prompt string into a `PromptScore`.
 *
 * The scorer iterates over each dimension's rules, takes the highest-scoring
 * hit per dimension, and computes a weighted overall score. Evidence strings
 * are concatenated so the CLI can show the user WHY a dimension scored low.
 *
 * We chose "best of N rules per dimension" instead of averaging because a
 * single strong signal (e.g. "You are a senior engineer") should not be
 * diluted by weaker signals in the same prompt.
 */

import {
  DEFAULT_WEIGHTS,
  DIMENSIONS,
  type DimensionRule,
} from "./rules.js";
import {
  DIMENSION_LABELS,
  type DimensionId,
  type DimensionScore,
  type PromptScore,
  type RuleHit,
} from "./types.js";

/** Threshold below which the prompt is flagged for rewrite. */
export const REWRITE_THRESHOLD = 0.6;

export interface ScoreOptions {
  /** Per-dimension weights override (must cover all dimensions). */
  weights?: Partial<Record<DimensionId, number>>;
}

/** Run a single rule and normalize its output. Returns null when no match. */
function runRule(
  prompt: string,
  rule: { name: string; check: DimensionRule["rules"][number]["check"] },
): RuleHit | null {
  try {
    return rule.check(prompt);
  } catch (err) {
    // A buggy rule should never kill the whole score. Log + treat as no hit.
    console.error(`[scorer] rule "${rule.name}" threw:`, err);
    return null;
  }
}

/** Pick the best hit across all rules for a single dimension. */
function bestHitFor(
  prompt: string,
  dim: DimensionRule,
): { score: number; evidence: string[] } {
  let best: RuleHit | null = null;
  const evidence: string[] = [];
  for (const rule of dim.rules) {
    const hit = runRule(prompt, rule);
    if (!hit) continue;
    if (hit.evidence) evidence.push(hit.evidence);
    if (!best || hit.score > best.score) best = hit;
  }
  // No rule matched → treat as missing signal. Risk defaults to 0.5 (uncertain),
  // other dimensions default to 0 (clearly lacking).
  const fallback = dim.id === "risk" ? 0.5 : 0;
  return { score: best?.score ?? fallback, evidence };
}

/** Compute the full `PromptScore` for a prompt. */
export function scorePrompt(prompt: string, opts: ScoreOptions = {}): PromptScore {
  const trimmed = prompt.trim();
  if (!trimmed) {
    throw new Error("Cannot score an empty prompt.");
  }

  const dimensions: DimensionScore[] = DIMENSIONS.map((dim) => {
    const { score, evidence } = bestHitFor(trimmed, dim);
    const weight = opts.weights?.[dim.id] ?? DEFAULT_WEIGHTS[dim.id];
    return {
      id: dim.id,
      label: DIMENSION_LABELS[dim.id],
      score: clamp01(score),
      weight,
      evidence,
    };
  });

  const overall = weightedAverage(dimensions);
  return {
    dimensions,
    overall,
    needsRewrite: overall < REWRITE_THRESHOLD,
  };
}

/* ----------------------------- helpers ----------------------------- */

function clamp01(n: number): number {
  if (Number.isNaN(n)) return 0;
  if (n < 0) return 0;
  if (n > 1) return 1;
  return n;
}

function weightedAverage(dims: DimensionScore[]): number {
  const totalWeight = dims.reduce((s, d) => s + d.weight, 0) || 1;
  const weighted = dims.reduce((s, d) => s + d.score * d.weight, 0);
  return clamp01(weighted / totalWeight);
}

/** Pretty-print a score for the CLI table view. */
export function formatScore(score: number): string {
  return `${(score * 100).toFixed(0)}/100`;
}