import { z } from "zod";

/**
 * Env vars for the "publish → rebuild static blog" webhook.
 * Both are optional: when absent, triggerBlogRebuild() is a no-op, so local
 * dev and migrations never try to reach GitHub.
 */
export const blogRebuildEnvSchema = z.object({
  GITHUB_DISPATCH_TOKEN: z.string().optional(),
  GITHUB_REPO: z.string().optional(),
});
