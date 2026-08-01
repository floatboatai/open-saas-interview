import * as z from "zod";

// Limits are configuration, not constants: the right numbers depend on how
// expensive the model is and how much abuse the deployment expects. The
// defaults are deliberately generous enough not to get in a real user's way.
export const aiCostControlEnvSchema = z.object({
  AI_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
  AI_RATE_LIMIT_PER_USER: z.coerce.number().int().positive().default(10),
});
