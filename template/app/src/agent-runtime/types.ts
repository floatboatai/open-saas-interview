import * as z from "zod";

// errorCategories is the stable taxonomy used by retries, alerts, and the UI.
export const errorCategories = [
  "PROVIDER_TRANSIENT",
  "RATE_LIMIT",
  "TIMEOUT",
  "STRUCTURE",
  "SECURITY",
  "CANCELLED",
  "INFRASTRUCTURE",
  "UNKNOWN",
] as const;

export type AgentErrorCategory = (typeof errorCategories)[number];

// promptOptimizationSchema is the structured contract for the optimizer step.
export const promptOptimizationSchema = z.object({
  score: z.number().int().min(0).max(100),
  rewrittenPrompt: z.string().min(1).max(8_000),
  missingConstraints: z.array(z.string().min(1).max(200)).max(12),
  rationale: z.string().min(1).max(1_000),
});

export type PromptOptimization = z.infer<typeof promptOptimizationSchema>;

// animationDraftSchema is the only model output accepted by the generator.
export const animationDraftSchema = z.object({
  title: z.string().min(1).max(120),
  html: z.string().min(1).max(30_000),
  css: z.string().min(1).max(40_000),
  javascript: z.string().max(30_000),
  explanation: z.string().min(1).max(2_000),
  warnings: z.array(z.string().min(1).max(500)).max(20),
});

export type AnimationDraft = z.infer<typeof animationDraftSchema>;

// ValidationIssue describes one deterministic safety or syntax finding.
export type ValidationIssue = {
  source: "html" | "css" | "javascript";
  code: string;
  message: string;
};

// AnimationValidationReport is persisted with the final artifact.
export type AnimationValidationReport = {
  valid: boolean;
  issues: ValidationIssue[];
};

// animationValidationReportSchema validates persisted deterministic checkpoints.
export const animationValidationReportSchema = z.object({
  valid: z.boolean(),
  issues: z.array(
    z.object({
      source: z.enum(["html", "css", "javascript"]),
      code: z.string(),
      message: z.string(),
    }),
  ),
});

// AgentRuntimeError carries retry semantics without leaking provider details.
export class AgentRuntimeError extends Error {
  /** Creates a categorized error that the workflow can handle deterministically. */
  constructor(
    message: string,
    readonly category: AgentErrorCategory,
    readonly retryable: boolean,
    readonly code?: string,
  ) {
    super(message);
    this.name = "AgentRuntimeError";
  }
}
