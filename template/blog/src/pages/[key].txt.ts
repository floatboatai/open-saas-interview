import type { APIRoute, GetStaticPaths } from "astro";

/**
 * Serves the IndexNow ownership key at `/<key>.txt`.
 *
 * IndexNow only accepts submissions for a host that serves the key as plain
 * text, so the key file has to ship with the site. Generating it from
 * `INDEXNOW_KEY` keeps the secret out of the repository, and the route
 * disappears entirely when the variable is unset.
 */
const key = process.env.INDEXNOW_KEY;

export const getStaticPaths: GetStaticPaths = () =>
  key ? [{ params: { key } }] : [];

export const GET: APIRoute = () =>
  new Response(key, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
