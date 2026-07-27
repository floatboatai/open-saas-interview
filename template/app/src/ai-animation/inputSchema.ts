import * as z from "zod";
import { PROMPT_MAX_LENGTH } from "./constants";

export const generateHtmlAnimationInputSchema = z.object({
  prompt: z.string().min(1).max(PROMPT_MAX_LENGTH),
});

export type GenerateHtmlAnimationInput = z.infer<
  typeof generateHtmlAnimationInputSchema
>;
