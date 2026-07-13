import * as z from "zod";

export const promptScoreSchema = z.object({
  clarity: z
    .number()
    .min(0)
    .max(10)
    .describe("How clear and unambiguous the prompt is (0-10)"),
  specificity: z
    .number()
    .min(0)
    .max(10)
    .describe("How specific the prompt is about goals, constraints, and context (0-10)"),
  actionability: z
    .number()
    .min(0)
    .max(10)
    .describe("How actionable the prompt is for an AI to produce useful output (0-10)"),
  overall: z
    .number()
    .min(0)
    .max(10)
    .describe("Overall prompt quality score (0-10)"),
});

export type PromptScore = z.infer<typeof promptScoreSchema>;

export const optimizedPromptSchema = z.object({
  originalScores: promptScoreSchema.describe("Quality scores for the original prompt"),
  optimizedPrompt: z
    .string()
    .describe("Rewritten prompt that is clearer, more specific, and more actionable"),
  optimizedScores: promptScoreSchema.describe(
    "Quality scores for the optimized prompt",
  ),
  improvements: z
    .array(z.string())
    .min(1)
    .max(6)
    .describe("Bullet-point summary of what was improved in the rewrite"),
});

export type OptimizedPromptResult = z.infer<typeof optimizedPromptSchema>;

export type OptimizePromptOutput = OptimizedPromptResult & {
  originalPrompt: string;
};
