import type { AnimationDraft, ValidationIssue } from "./types";

export const OPTIMIZER_SYSTEM_PROMPT = `You improve prompts for a self-contained HTML animation generator. Preserve the user's intent, add concrete visual, timing, sizing, interaction, and accessibility constraints, and never request external assets or network access. Return only the requested structured JSON.`;

export const REVISION_OPTIMIZER_SYSTEM_PROMPT = `You improve a user's adjustment instruction for an existing self-contained HTML animation. Preserve the requested delta exactly, add only concrete constraints needed to make the change unambiguous, and do not invent unrelated visual or behavioral changes. Never request external assets or network access. Return only the requested structured JSON.`;

export const GENERATOR_SYSTEM_PROMPT = `You create safe, self-contained HTML animations. Return separate HTML, CSS, and JavaScript fields. Use only simple semantic HTML elements, CSS, Canvas APIs, requestAnimationFrame, timers, and DOM selection. Do not use external resources, SVG, network APIs, browser storage, cookies, navigation, workers, dynamic imports, eval, or Function. Return only the requested structured JSON.`;

/** Builds a complete replacement request from one revision delta and base artifact. */
export function buildRevisionPrompt(
  instruction: string,
  baseDraft: AnimationDraft,
): string {
  return [
    `Adjustment instruction: ${instruction}`,
    `Current validated artifact: ${JSON.stringify(baseDraft)}`,
    "Preserve all visual structure, animation timing, interaction, responsive behavior, and accessibility behavior that the instruction does not explicitly change.",
    "Return a complete replacement artifact, not a patch or partial snippet.",
  ].join("\n\n");
}

/** Builds the repair prompt from deterministic validator findings. */
export function buildRepairPrompt(
  prompt: string,
  draft: AnimationDraft,
  issues: ValidationIssue[],
): string {
  return [
    "Repair the generated animation without changing its main visual intent.",
    `Original request: ${prompt}`,
    `Validation issues: ${JSON.stringify(issues)}`,
    `Rejected draft: ${JSON.stringify(draft)}`,
    "Return a complete replacement that satisfies every safety finding.",
  ].join("\n\n");
}
