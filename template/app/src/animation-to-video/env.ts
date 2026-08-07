import * as z from "zod";

export const animationToVideoEnvSchema = z.object({
  ANIMATION_STORAGE: z.enum(["local", "wasp"]).optional(),
});
