import * as z from "zod";

const animationModelModeSchema = z.enum(["mock", "real"]);

export const animationStudioEnvSchema = z
  .object({
    ANIMATION_MODEL_MODE: animationModelModeSchema.default("mock"),
    ANIMATION_EXPORT_STORAGE: z.enum(["local", "s3"]).default("local"),
    ANIMATION_EXPORT_LOCAL_DIR: z.string().optional(),
    ANIMATION_MODEL_PROVIDER: z
      .enum(["openai-compatible"])
      .default("openai-compatible"),
    ANIMATION_MODEL_BASE_URL: z.string().optional(),
    ANIMATION_MODEL_API_KEY: z.string().optional(),
    ANIMATION_MODEL_NAME: z.string().optional(),
    ANIMATION_MODEL_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(300_000)
      .default(120_000),
    ANIMATION_MODEL_MAX_RETRIES: z.coerce
      .number()
      .int()
      .min(0)
      .max(3)
      .default(1),
  })
  .superRefine((config, ctx) => {
    if (config.ANIMATION_MODEL_MODE !== "real") {
      return;
    }

    for (const key of [
      "ANIMATION_MODEL_BASE_URL",
      "ANIMATION_MODEL_API_KEY",
      "ANIMATION_MODEL_NAME",
    ] as const) {
      if (!config[key]) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} is required when ANIMATION_MODEL_MODE is real`,
        });
      }
    }
  });
