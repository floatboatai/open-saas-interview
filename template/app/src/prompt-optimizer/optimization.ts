import * as z from "zod";

/** 单一维度的分数与短评语 */
export const dimensionScoreSchema = z.object({
  // 1–10 整数分
  score: z.number().int().min(1).max(10).describe("Score from 1 to 10"),
  // 中文短评语，解释打分依据
  rationale: z
    .string()
    .describe("One short rationale in Chinese, at most 40 characters"),
});

export type DimensionScore = z.infer<typeof dimensionScoreSchema>;

/** 一套完整评分卡（四个维度 + 综合分） */
export const scorecardSchema = z.object({
  clarity: dimensionScoreSchema.describe("清晰度 Clarity"),
  specificity: dimensionScoreSchema.describe("具体性 Specificity"),
  constraints: dimensionScoreSchema.describe("约束完整性 Constraints"),
  actionability: dimensionScoreSchema.describe("可执行性 Actionability"),
  overall: z
    .number()
    .int()
    .min(1)
    .max(10)
    .describe("综合分 Overall Score from 1 to 10"),
});

export type Scorecard = z.infer<typeof scorecardSchema>;

/** 模型返回的改写与两侧评分（原始 Prompt 由调用方持有） */
export const optimizationModelResultSchema = z.object({
  optimizedPrompt: z
    .string()
    .describe(
      "Rewritten prompt in the SAME primary language as the original (Chinese in → Chinese out; never translate)",
    ),
  originalScores: scorecardSchema.describe("Scores for the original prompt"),
  optimizedScores: scorecardSchema.describe("Scores for the optimized prompt"),
});

export type OptimizationModelResult = z.infer<
  typeof optimizationModelResultSchema
>;

/** 完整优化结果：含原始 Prompt，供前端对比展示 */
export type OptimizationResult = OptimizationModelResult & {
  originalPrompt: string;
};

/** 评分维度在 UI 上的展示顺序与中文标签 */
export const SCORE_DIMENSIONS = [
  { key: "clarity", label: "清晰度" },
  { key: "specificity", label: "具体性" },
  { key: "constraints", label: "约束完整性" },
  { key: "actionability", label: "可执行性" },
] as const satisfies ReadonlyArray<{
  key: keyof Omit<Scorecard, "overall">;
  label: string;
}>;
