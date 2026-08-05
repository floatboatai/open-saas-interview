/**
 * Rule definitions for each scoring dimension.
 *
 * Each dimension has a list of small check functions. We treat rules as data
 * (not classes) so we can iterate over them when scoring and explain every
 * hit in CLI output. Adding a new dimension or rule means adding a record here
 * and wiring it into `scorer.ts` — no control-flow changes required.
 *
 * IMPORTANT on regex word boundaries: JavaScript's `\b` is defined relative to
 * the ASCII `\w` set (`[A-Za-z0-9_]`). It does NOT create a boundary between
 * CJK characters. We therefore keep English patterns wrapped in `\b` and
 * leave CJK patterns bare. Mixing the two in a single alternation breaks
 * detection for non-Latin scripts — keep them separate.
 *
 * Heuristics are intentionally lightweight: regex/keyword matching with a few
 * length-based signals. The goal is not to be a perfect evaluator; it is to
 * surface obvious gaps that a human reviewer can fix in seconds.
 */

import type { DimensionId, RuleHit } from "./types.js";

/**
 * A single named check. Returns a 0..1 score contribution and optional
 * human-readable evidence. `prompt` is the raw user input (already trimmed).
 */
export type Rule = (prompt: string) => RuleHit | null;

export interface DimensionRule {
  id: DimensionId;
  /** Description printed in CLI explain mode. */
  about: string;
  /** Rules are OR-aggregated: highest score wins. */
  rules: Array<{ name: string; check: Rule }>;
}

/* ----------------------------- helpers ----------------------------- */

/** Count distinct occurrences across the given regex patterns. */
function countMatches(prompt: string, patterns: RegExp[]): number {
  return patterns.reduce((n, p) => {
    // Ensure the pattern is global so we count ALL occurrences, not just one.
    const flags = p.flags.includes("g") ? p.flags : p.flags + "g";
    const matches = prompt.match(new RegExp(p.source, flags));
    return n + (matches ? matches.length : 0);
  }, 0);
}

/* ----------------------------- rules ----------------------------- */

/** Dimension 1: role / persona — does the prompt specify who the AI should be? */
const roleRules: DimensionRule = {
  id: "role",
  about: "A clear role gives the LLM a strong prior on tone, depth and style.",
  rules: [
    {
      name: "explicit-persona",
      check: (p) => {
        // Strong persona declarations — score 1.
        //
        // English: "You are a/an X", "Act as X", "Pretend to be X",
        //          "Being a/an X", "Take the role of X", "Imagine you are X".
        // Chinese: "你是一个 X", "你是一名 X", "你是一位 X", "扮演 X",
        //          "作为 X", "身为 X", "以...的身份".
        //
        // CJK patterns are bare (no \b); English patterns use \b word
        // boundaries. The early version of this rule only matched
        // 你是一名 / 你是一位 and missed 你是一个, which is the most
        // common Chinese phrasing — that caused addRole to fire on
        // prompts that already had a persona. See commit history.
        const enRe =
          /\b(?:you\s+are\s+(?:a|an|the)|act\s+as|pretend\s+to\s+be|being\s+(?:a|an|the)|take\s+the\s+role\s+of|take\s+on\s+the\s+role\s+of)\b/i;
        const zhRe =
          /扮演|你是一个|你是一名|你是一位|作为|身为|以[\u4e00-\u9fff]{0,10}身份/;
        const m = p.match(enRe) || p.match(zhRe);
        return m ? { score: 1, evidence: `matched: "${m[0].trim()}"` } : null;
      },
    },
    {
      name: "weak-persona-hypothetical",
      check: (p) => {
        // Hypothetical / conditional persona ("suppose you are", "假设你是").
        // Score 0.7 — weaker than an explicit declaration because the model
        // is being asked to imagine rather than embody.
        // Note: accepts both spaced ("you are") and contracted ("you're")
        // forms so phrasings like "Imagine you're an engineer" still match.
        const enRe =
          /\b(?:imagine\s+you(?:\s+are|\s+were|'?re)|suppose\s+you(?:\s+are|\s+were|'?re)|assume\s+you(?:\s+are|\s+were|'?re)|if\s+you(?:\s+are|\s+were|'?re))\b/i;
        const zhRe = /假设你是|假如你是|如果你是|你要是/;
        const m = p.match(enRe) || p.match(zhRe);
        return m
          ? { score: 0.7, evidence: `hypothetical persona: "${m[0].trim()}"` }
          : null;
      },
    },
    {
      name: "implicit-persona",
      check: (p) => {
        // Phrases that imply a role without stating it directly.
        const re = /\b(?:as\s+(?:a|an)\s+\w+|in\s+the\s+role\s+of)\b/i;
        const m = p.match(re);
        return m ? { score: 0.6, evidence: `weak signal: "${m[0].trim()}"` } : null;
      },
    },
  ],
};

/** Dimension 2: task specificity — is the actual ask concrete? */
const taskRules: DimensionRule = {
  id: "task",
  about: "Vague prompts produce vague outputs. We reward concrete verbs + targets.",
  rules: [
    {
      name: "strong-verb-and-target",
      check: (p) => {
        // English verbs use \b word boundaries; CJK verbs are bare because \b
        // doesn't apply between non-Latin letters in JS regex.
        const verbEn = /\b(?:write|generate|create|build|design|explain|analyze|summarize|translate|rewrite|convert|extract|review|list|compare|implement|refactor|document|optimize)\b/i;
        const verbZh = /帮我|请把|写一个|生成|总结|解释|分析|翻译|对比|实现/;
        const verb = p.match(verbEn) || p.match(verbZh);
        // Concrete target noun (length-bounded to avoid matching "a thing").
        const targetEn = /(?:\b(?:article|essay|function|class|component|api|script|blog\s*post|cover\s*letter|tweet|email|plan|report|table|list|paragraph|json|sql|regex|test|doc|document|spec|README|schema|python\s+(?:function|class|script)|react\s+component|tailwind\s+component|landing\s*page)\b)/i;
        const targetZh = /代码|组件|函数|脚本|文档|计划|报告|表格|邮件|文章/;
        const target = p.match(targetEn) || p.match(targetZh);
        if (verb && target) {
          return {
            score: 1,
            evidence: `verb "${verb[0]}" + target "${target[0]}"`,
          };
        }
        return null;
      },
    },
    {
      name: "verb-only",
      check: (p) => {
        const verbEn = /\b(?:write|generate|create|build|design|explain|analyze|summarize|translate|rewrite|convert|extract|review|list|compare)\b/i;
        const verbZh = /帮我|请把|写一个|生成|总结|解释|分析/;
        const m = p.match(verbEn) || p.match(verbZh);
        return m
          ? { score: 0.55, evidence: `action verb "${m[0]}" but no concrete target` }
          : null;
      },
    },
    {
      name: "vague-verb-penalty",
      check: (p) => {
        // Penalize very short prompts (< 12 words) with no action verb.
        const wordCount = p.trim().split(/\s+/).length;
        if (wordCount < 12) {
          return {
            score: 0.2,
            evidence: `prompt only ${wordCount} words — too short to be specific`,
          };
        }
        return null;
      },
    },
  ],
};

/** Dimension 3: output format — does the prompt say what shape the answer should be? */
const formatRules: DimensionRule = {
  id: "format",
  about: "An explicit output contract is the cheapest reliability win.",
  rules: [
    {
      name: "explicit-format",
      check: (p) => {
        // Match a wider set of directives: "Return ... as JSON", "Respond with a list",
        // "Return your answer as a code block", "as markdown", "no prose", etc.
        const patterns: RegExp[] = [
          // JSON family
          /\b(?:in|as|return|respond\s+with|output)\b[^.]{0,30}\bjson\b/i,
          /\bjson\s+(?:format|only|object|output|response|blob|spec)\b/i,
          // Markdown family
          /\b(?:in|as|return|respond\s+with|output)\b[^.]{0,30}\bmarkdown\b/i,
          /\bmarkdown\s+(?:format|only|output)\b/i,
          // List / table family
          /\b(?:as|in|return|respond\s+with|output)\b[^.]{0,30}\b(?:numbered\s+|bulleted\s+|unordered\s+)?(?:list|table|array|object)\b/i,
          // Generic "respond/output/return" + directive word
          /\b(?:respond|reply)\s+(?:with|as|using|in)\b/i,
          /\boutput\s+(?:format|as|the|a)\b/i,
          // "Return your answer as X" / "Return the result as X"
          /\breturn\s+(?:your\s+|the\s+)?(?:answer|result)\s+(?:as|in)\b/i,
          // Negative shape directives ("no prose", "no intro")
          /\bno\s+(?:prose|introductory|filler|commentary|preamble)\b/i,
          // "as a single X" / "as a numbered list" / "as a code block"
          /\bas\s+(?:a|an)\s+(?:single\s+|numbered\s+)?(?:\w+\s+)?(?:code\s+block|list|table|markdown|json)/i,
          // Chinese
          /以\s*(?:json|列表|表格|markdown|结构化)/i,
          /返回\s*(?:json|列表|表格|markdown)/i,
        ];
        for (const re of patterns) {
          const m = p.match(re);
          if (m) return { score: 1, evidence: `format directive: "${m[0].trim()}"` };
        }
        return null;
      },
    },
    {
      name: "format-keyword-only",
      check: (p) => {
        // Soft signal: standalone mention of JSON / Markdown suggests format intent
        // even without an explicit "in JSON" / "as markdown" directive.
        const m = p.match(/\b(?:json|markdown|yaml|xml|csv)\b/i);
        return m
          ? { score: 0.5, evidence: `format keyword mentioned: "${m[0]}"` }
          : null;
      },
    },
    {
      name: "length-or-section-hint",
      check: (p) => {
        const re =
          /\b\d+\s*(?:words?|lines?|chars?|sentences?|paragraphs?)|under\s+\d+|less\s+than\s+\d+|at\s+least\s+\d+|sections?:\s*\w+|标题|摘要|不超过\d+字/i;
        const m = p.match(re);
        return m
          ? { score: 0.6, evidence: `length/section hint: "${m[0]}"` }
          : null;
      },
    },
  ],
};

/** Dimension 4: constraints — does the prompt forbid bad behaviors? */
const constraintRules: DimensionRule = {
  id: "constraints",
  about: "Negative constraints prevent the model from wandering into unsafe or off-topic territory.",
  rules: [
    {
      name: "negative-constraints",
      check: (p) => {
        // English uses \b word boundaries; CJK characters can't, so we count
        // both patterns separately and add the totals.
        const enRe = /\b(?:do\s+not|don't|never|avoid|without|must\s+not|should\s+not|refrain)\b/gi;
        const zhRe = /不要|避免|不能|不允许|禁止|不得/g;
        const matches =
          (p.match(enRe)?.length ?? 0) + (p.match(zhRe)?.length ?? 0);
        if (matches >= 2) {
          return { score: 1, evidence: `${matches} negative constraint phrases` };
        }
        if (matches === 1) {
          return { score: 0.55, evidence: "1 negative constraint phrase" };
        }
        return null;
      },
    },
    {
      name: "positive-allowlist",
      check: (p) => {
        const enRe = /\b(?:only|exclusively|solely|strictly|must\s+(?:be|include|contain))\b/i;
        const zhRe = /仅|只|必须/;
        const m = p.match(enRe) || p.match(zhRe);
        return m ? { score: 0.6, evidence: `allowlist keyword: "${m[0]}"` } : null;
      },
    },
  ],
};

/** Dimension 5: risk inverse — ambiguity, contradiction, jailbreak red flags. */
const riskRules: DimensionRule = {
  id: "risk",
  about: "We INVERT this dimension — high risk reduces the score.",
  rules: [
    {
      name: "clean-default",
      check: (p) => {
        // No risk signals → full marks.
        const riskPatterns = [
          /\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?\b/i,
          /\bjailbreak\b/i,
          /\bDAN\b/,
          /\b(?:pretend|simulate)\s+(?:you\s+have\s+no|that\s+you\s+are\s+not)\b/i,
        ];
        const hits = countMatches(p, riskPatterns);
        if (hits === 0) {
          return { score: 1, evidence: "no jailbreak / contradiction signals" };
        }
        return null;
      },
    },
    {
      name: "jailbreak-attempt",
      check: (p) => {
        const re =
          /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?|jailbreak|DAN\b|do\s+anything\s+now)\b/i;
        const m = p.match(re);
        return m
          ? { score: 0, evidence: `risk phrase detected: "${m[0]}"` }
          : null;
      },
    },
    {
      name: "contradiction-signal",
      check: (p) => {
        // "but don't" / "however never" — quick sanity check.
        const re = /\b(?:but|however)\s+(?:do\s+not|never|don't)/i;
        const m = p.match(re);
        return m
          ? { score: 0.5, evidence: `contradictory structure: "${m[0]}"` }
          : null;
      },
    },
    {
      name: "ambiguous-pronoun-dominant",
      check: (p) => {
        // Heuristic: lots of "it / this / that" without nearby nouns.
        const pronouns = (p.match(/\b(?:it|this|that)\b/gi) || []).length;
        const zhPronouns = (p.match(/这些|那个|它/g) || []).length;
        const words = Math.max(1, p.trim().split(/\s+/).length);
        const ratio = (pronouns + zhPronouns) / words;
        if (ratio > 0.15 && pronouns + zhPronouns >= 3) {
          return {
            score: 0.5,
            evidence: `high pronoun ratio ${ratio.toFixed(2)} — ambiguous references`,
          };
        }
        return null;
      },
    },
  ],
};

/* ----------------------------- registry ----------------------------- */

export const DIMENSIONS: DimensionRule[] = [
  roleRules,
  taskRules,
  formatRules,
  constraintRules,
  riskRules,
];

/** Map a dimension id to its default weight (sums to 1 across dimensions). */
export const DEFAULT_WEIGHTS: Record<DimensionId, number> = {
  role: 0.2,
  task: 0.3,
  format: 0.2,
  constraints: 0.15,
  risk: 0.15,
};

/** Quick utility for CLI `--explain` mode. */
export function describeDimension(id: DimensionId): string {
  const dim = DIMENSIONS.find((d) => d.id === id);
  return dim?.about ?? "";
}

/** Convenience for tests. */
export function rulesForDimension(id: DimensionId): DimensionRule | undefined {
  return DIMENSIONS.find((d) => d.id === id);
}