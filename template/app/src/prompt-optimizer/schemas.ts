import * as z from "zod";

export const promptOptimizationResultSchema = z.object({
  optimizedPrompt: z.string().min(1),
  clarityScore: z.number().int().min(1).max(10),
  specificityScore: z.number().int().min(1).max(10),
  safetyScore: z.number().int().min(1).max(10),
  suggestions: z.string().optional(),
});

export type PromptOptimizationResult = z.infer<
  typeof promptOptimizationResultSchema
>;
