import * as z from "zod";

export const blogEnvSchema = z.object({
  BLOG_SITE_URL: z.string().url(),
});
