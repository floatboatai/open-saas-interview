/**
 * Rewrite strategies — each one targets a specific weak dimension.
 *
 * Strategies are intentionally simple text transforms. They mutate the prompt
 * by prepending/appending blocks. We do NOT use a remote LLM here: that would
 * make the tool slow, expensive, and impossible to run in CI. Instead, each
 * strategy is a deterministic template — fast, deterministic, and testable.
 *
 * If we ever want LLM-based rewriting later, we can add a fifth strategy that
 * calls an LLM and keep the existing four as a fast local baseline.
 */

import type { DimensionId, RewriteOp, StrategyId } from "./types.js";

/** A strategy decides whether to fire, and if so, returns the new prompt. */
export interface StrategyContext {
  prompt: string;
  /** The dimensions currently scoring low. Strategies use this to decide if they apply. */
  weakDimensions: Set<DimensionId>;
  /** Per-dimension evidence (handy for "why did this fire" explanations). */
  dimensionEvidence: Record<DimensionId, string[]>;
}

export type Strategy = (ctx: StrategyContext) => RewriteResult;

export interface RewriteResult {
  applied: boolean;
  prompt: string;
  op: RewriteOp;
}

const noop = (strategy: StrategyId, reason: string): RewriteResult => ({
  applied: false,
  prompt: "",
  op: { strategy, applied: false, reason },
});

/* ----------------------------- helpers ----------------------------- */

/** True if the prompt already contains a clear role assignment. */
function hasRole(p: string): boolean {
  return /(you\s+are\s+(?:a|an|the)\b|act\s+as\b|pretend\s+to\s+be\b|扮演|你是一名|你是一位)/i.test(p);
}

/** True if the prompt already specifies an output format. */
function hasFormatDirective(p: string): boolean {
  return /\b(in\s+json|as\s+json|markdown|as\s+a\s+(?:list|table|bullet|json)|respond\s+with|output\s+(?:format|as)|以\s*json|以\s*列表|以\s*表格|标题|摘要)/i.test(p);
}

/** True if the prompt has any negative-constraint phrasing. */
function hasNegativeConstraints(p: string): boolean {
  return /\b(do\s+not|don't|never|avoid|without|must\s+not|should\s+not|禁止|不要|避免|不能|不允许)/i.test(p);
}

/** Detect language hint so we can pick matching templates. */
function looksChinese(p: string): boolean {
  return /[\u4e00-\u9fff]/.test(p);
}

/* ----------------------------- strategies ----------------------------- */

/**
 * Strategy 1: inject a role/persona when the prompt is missing one AND the
 * "role" dimension is weak.
 */
export const addRole: Strategy = ({ prompt, weakDimensions, dimensionEvidence }) => {
  const strategy: StrategyId = "addRole";
  if (!weakDimensions.has("role")) {
    return noop(strategy, "role dimension already strong");
  }
  if (hasRole(prompt)) {
    return noop(strategy, "prompt already contains a role assignment");
  }

  // Pick a role that broadly fits the request.
  const enRole = "You are a senior engineer and technical writer with 10+ years of experience.";
  const zhRole = "你是一名资深软件工程师和技术作者，拥有 10 年以上的行业经验。";
  const roleLine = looksChinese(prompt) ? zhRole : enRole;
  const optimized = `${roleLine}\n\n${prompt}`;

  return {
    applied: true,
    prompt: optimized,
    op: {
      strategy,
      applied: true,
      reason: "role dimension below threshold; injecting expert persona",
      trigger: dimensionEvidence.role[0],
    },
  };
};

/**
 * Strategy 2: append an output-format directive when the prompt leaves
 * formatting undefined AND the "format" dimension is weak.
 */
export const addFormat: Strategy = ({ prompt, weakDimensions, dimensionEvidence }) => {
  const strategy: StrategyId = "addFormat";
  if (!weakDimensions.has("format")) {
    return noop(strategy, "format dimension already strong");
  }
  if (hasFormatDirective(prompt)) {
    return noop(strategy, "prompt already specifies an output format");
  }

  // Try to infer a format from the verb + target.
  const wantsList = /\b(list|enumerate|列出|列举)\b/i.test(prompt);
  const wantsJson = /\b(json|object|map|structured\s+data|schema)\b/i.test(prompt);
  let directive: string;
  if (wantsJson) {
    directive = "Return your answer as a single JSON object with explicit keys. No prose around it.";
  } else if (wantsList) {
    directive = "Return your answer as a numbered list. No introductory paragraphs.";
  } else if (looksChinese(prompt)) {
    directive = "请以结构化的 Markdown 形式输出，包含明确的标题和分点。";
  } else {
    directive = "Structure your answer using Markdown: a short intro, then sections with H2 headings, then a short summary.";
  }

  const optimized = `${prompt}\n\n${directive}`;

  return {
    applied: true,
    prompt: optimized,
    op: {
      strategy,
      applied: true,
      reason: "format dimension below threshold; appending output contract",
      trigger: dimensionEvidence.format[0],
    },
  };
};

/**
 * Strategy 3: append a small negative-constraint block when there are no
 * constraints AND the "constraints" dimension is weak.
 */
export const addConstraints: Strategy = ({
  prompt,
  weakDimensions,
  dimensionEvidence,
}) => {
  const strategy: StrategyId = "addConstraints";
  if (!weakDimensions.has("constraints")) {
    return noop(strategy, "constraints dimension already strong");
  }
  if (hasNegativeConstraints(prompt)) {
    return noop(strategy, "prompt already contains negative constraints");
  }

  const enBlock =
    "Constraints:\n- Do not invent APIs or libraries that don't exist.\n- Do not include personal opinions or filler.\n- Stay within the requested length.";
  const zhBlock = "约束：\n- 不要编造不存在的 API 或库。\n- 不要包含主观意见或填充内容。\n- 保持在请求的字数范围内。";
  const block = looksChinese(prompt) ? zhBlock : enBlock;
  const optimized = `${prompt}\n\n${block}`;

  return {
    applied: true,
    prompt: optimized,
    op: {
      strategy,
      applied: true,
      reason: "constraints dimension below threshold; adding negative guard rails",
      trigger: dimensionEvidence.constraints[0],
    },
  };
};

/**
 * Strategy 4: append a small few-shot example when the task is concrete but
 * the prompt would benefit from a template. We only fire when both "format"
 * and "constraints" are already strong so we don't double-stuff the prompt.
 */
export const addFewShot: Strategy = ({ prompt, weakDimensions }) => {
  const strategy: StrategyId = "addFewShot";
  if (!weakDimensions.has("task")) {
    return noop(strategy, "task dimension already strong");
  }
  // Don't add examples if role/format are missing — fix those first.
  if (weakDimensions.has("role") || weakDimensions.has("format")) {
    return noop(strategy, "deferring until role and format are addressed");
  }
  if (looksChinese(prompt)) {
    const optimized = `${prompt}\n\n示例：\n输入：示例输入\n输出：示例输出`;
    return {
      applied: true,
      prompt: optimized,
      op: { strategy, applied: true, reason: "task still ambiguous; adding illustrative example" },
    };
  }
  const optimized = `${prompt}\n\nExample:\nInput: <example input>\nOutput: <example output>`;
  return {
    applied: true,
    prompt: optimized,
    op: { strategy, applied: true, reason: "task still ambiguous; adding illustrative example" },
  };
};

/** Ordered list of strategies. Order matters — early ones set up later ones. */
export const STRATEGIES: Array<{ id: StrategyId; fn: Strategy }> = [
  { id: "addRole", fn: addRole },
  { id: "addFormat", fn: addFormat },
  { id: "addConstraints", fn: addConstraints },
  { id: "addFewShot", fn: addFewShot },
];