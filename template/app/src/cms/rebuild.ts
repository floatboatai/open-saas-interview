/**
 * triggerBlogRebuild
 * ───────────────────────────────────────────────────────────────────────────
 * Fires a GitHub `repository_dispatch` event so the static blog is rebuilt and
 * redeployed with the latest published posts.
 *
 * Wired into the CMS write operations (operations.ts): whenever a post becomes
 * or stops being PUBLISHED (create / update / unpublish / content edit), this
 * is called. It is fire-and-forget — failures are logged but never block the
 * CMS response.
 *
 * Required env (only on the deployed Wasp app):
 *   GITHUB_DISPATCH_TOKEN  A GitHub PAT with `repo` (or `public_repo`) scope.
 *   GITHUB_REPO            Target repo as "owner/name".
 *
 * If either is missing the call is a no-op, so local dev / migrations never
 * try to hit GitHub.
 */

const GITHUB_API_URL = "https://api.github.com";

export async function triggerBlogRebuild(): Promise<void> {
  const token = process.env.GITHUB_DISPATCH_TOKEN;
  const repo = process.env.GITHUB_REPO; // e.g. "your-org/your-blog"

  if (!token || !repo) {
    console.info(
      "[blog-rebuild] GITHUB_DISPATCH_TOKEN / GITHUB_REPO not set; skipping dispatch.",
    );
    return;
  }

  const url = `${GITHUB_API_URL}/repos/${repo}/dispatches`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        event_type: "blog-rebuild",
        client_payload: { source: "wasp-cms" },
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      console.error(`[blog-rebuild] dispatch failed: ${res.status} ${body}`);
    } else {
      console.info(
        "[blog-rebuild] triggered repository_dispatch event: blog-rebuild",
      );
    }
  } catch (err) {
    console.error(`[blog-rebuild] failed to dispatch: ${err}`);
  }
}
