import { config } from "wasp/server";
import { type CmsSitemapApi } from "wasp/server/api";
import { buildSitemapXml } from "./service/sitemap";

/**
 * Dynamic sitemap endpoint: queries published posts fresh on every request
 * instead of writing to public/sitemap.xml. See the plan's Context section
 * for why — public/ is a build-time static bundle deployed separately from
 * the server in this repo's containerized deploy model (Railway/Fly.io), so
 * a server-side file write would never reach the already-built client.
 */
export const cmsSitemapApi: CmsSitemapApi = async (_req, res, context) => {
  const posts = await context.entities.CmsPost.findMany({
    where: { status: "published" },
    select: { slug: true, updatedAt: true, publishTime: true },
  });

  const xml = buildSitemapXml(config.frontendUrl, posts);
  res.set("Content-Type", "application/xml; charset=utf-8");
  res.status(200).send(xml);
};
