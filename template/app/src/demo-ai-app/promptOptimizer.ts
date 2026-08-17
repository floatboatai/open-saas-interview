import * as z from "zod";

export type PromptScoreDimension = z.infer<typeof promptScoreDimensionSchema>;
export const promptScoreDimensionSchema = z.object({
  name: z
    .string()
    .describe(
      'name of the scoring dimension, e.g. "clarity", "specificity", "constraint completeness", "actionability"',
    ),
  score: z
    .number()
    .min(0)
    .max(100)
    .describe("score for this dimension, from 0 to 100"),
  comment: z
    .string()
    .describe("short comment explaining the score for this dimension"),
});

export type PromptOptimization = z.infer<typeof promptOptimizationSchema>;
export const promptOptimizationSchema = z.object({
  optimizedPrompt: z
    .string()
    .describe(
      "the rewritten, improved prompt. MUST be in the same language as the original prompt the user provided.",
    ),
  overallScore: z
    .number()
    .min(0)
    .max(100)
    .describe("overall score of the original prompt, from 0 to 100"),
  optimizedScore: z
    .number()
    .min(0)
    .max(100)
    .describe("estimated overall score of the optimized prompt, from 0 to 100"),
  dimensions: promptScoreDimensionSchema
    .array()
    .describe("scores for each dimension of the original prompt"),
  suggestions: z
    .string()
    .array()
    .describe("actionable suggestions for improving the prompt"),
});
