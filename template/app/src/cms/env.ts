import * as z from "zod";

export const cmsEnvSchema = z.object({
  BLOG_MODULE_PATH: z.string().optional(),
  SITE_URL: z.string().url().optional(),
});
