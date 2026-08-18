#!/usr/bin/env node
/**
 * Tells search engines which URLs changed in this deploy, via IndexNow.
 *
 * Publishing a post used to end at "the sitemap now contains it, wait for a
 * crawl". This closes the loop: the built sitemap is diffed against the previous
 * deploy's snapshot and only new or updated URLs are submitted, so an unchanged
 * deploy submits nothing.
 *
 * Bing, Yandex, Seznam and Naver share the IndexNow protocol; Google does not
 * participate, which is why the sitemap + `lastmod` work above still matters.
 *
 * Usage:
 *   node ./scripts/notify-indexnow.mjs [--dry-run] [--all] [--fail-on-error]
 *
 * Environment:
 *   INDEXNOW_KEY   enables the step. Also served at /<key>.txt for ownership
 *                  verification (see src/pages/[key].txt.ts).
 *   PUBLIC_SITE_URL / DEPLOY_PRIME_URL   the origin that was built.
 *
 * @see https://www.indexnow.org/documentation
 */

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { isIndexable, resolveSiteUrl } from "../src/seo/constants.mjs";

const BLOG_ROOT = fileURLToPath(new URL("..", import.meta.url));
const DIST_DIR = path.join(BLOG_ROOT, "dist");
const SNAPSHOT_PATH = path.join(
  BLOG_ROOT,
  ".seo-cache",
  "sitemap-snapshot.json",
);
const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

/** IndexNow accepts at most 10 000 URLs per request. */
const MAX_URLS_PER_REQUEST = 10_000;

function parseArgs(argv) {
  return {
    dryRun: argv.includes("--dry-run"),
    all: argv.includes("--all"),
    failOnError: argv.includes("--fail-on-error"),
  };
}

/** Read `<loc>`/`<lastmod>` pairs out of the generated sitemaps. */
function readSitemap(distDir) {
  const entries = new Map();
  const files = readdirSync(distDir).filter(
    (name) =>
      name.startsWith("sitemap") &&
      name.endsWith(".xml") &&
      name !== "sitemap-index.xml",
  );
  for (const file of files) {
    const xml = readFileSync(path.join(distDir, file), "utf8");
    for (const block of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
      const loc = block[1].match(/<loc>([^<]+)<\/loc>/)?.[1];
      if (!loc) continue;
      entries.set(
        loc,
        block[1].match(/<lastmod>([^<]+)<\/lastmod>/)?.[1] ?? "",
      );
    }
  }
  return entries;
}

function readSnapshot() {
  try {
    return new Map(
      Object.entries(JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8"))),
    );
  } catch {
    return undefined;
  }
}

function writeSnapshot(entries) {
  mkdirSync(path.dirname(SNAPSHOT_PATH), { recursive: true });
  writeFileSync(
    SNAPSHOT_PATH,
    `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`,
  );
}

/** URLs that are new, or whose `lastmod` moved since the previous deploy. */
function diffUrls(current, previous) {
  return [...current.entries()]
    .filter(
      ([url, lastmod]) => !previous.has(url) || previous.get(url) !== lastmod,
    )
    .map(([url]) => url);
}

async function submit({ urls, key, siteUrl }) {
  const response = await fetch(INDEXNOW_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host: new URL(siteUrl).host,
      key,
      keyLocation: new URL(`/${key}.txt`, siteUrl).href,
      urlList: urls,
    }),
  });
  // 200 = accepted, 202 = accepted but key validation pending.
  if (!response.ok && response.status !== 202) {
    throw new Error(
      `IndexNow responded ${response.status} ${response.statusText}`,
    );
  }
  return response.status;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const key = process.env.INDEXNOW_KEY;
  const siteUrl = resolveSiteUrl();

  if (!isIndexable(process.env)) {
    console.log("• indexnow: non-production deployment, skipping.");
    return;
  }
  if (!key) {
    console.log("• indexnow: INDEXNOW_KEY not set, skipping.");
    return;
  }

  const current = readSitemap(DIST_DIR);
  if (current.size === 0) {
    console.log("• indexnow: sitemap is empty, nothing to submit.");
    return;
  }

  const previous = readSnapshot();
  // Without a snapshot (first run, or a cold CI cache) we submit everything
  // once rather than silently skipping the deploy that mattered.
  const changed =
    args.all || previous === undefined
      ? [...current.keys()]
      : diffUrls(current, previous);

  if (changed.length === 0) {
    console.log("• indexnow: no URLs changed since the last deploy.");
    return;
  }

  const batch = changed.slice(0, MAX_URLS_PER_REQUEST);
  if (batch.length < changed.length) {
    console.log(
      `! indexnow: ${changed.length} changed URLs, submitting the first ${batch.length}.`,
    );
  }

  if (args.dryRun) {
    console.log(`• indexnow (dry run): would submit ${batch.length} URL(s):`);
    for (const url of batch) console.log(`    ${url}`);
    return;
  }

  try {
    const status = await submit({ urls: batch, key, siteUrl });
    console.log(
      `✓ indexnow: submitted ${batch.length} URL(s) (HTTP ${status}).`,
    );
    writeSnapshot(current);
  } catch (error) {
    // A failed ping must not fail a deploy that already shipped successfully.
    console.error(`! indexnow: submission failed — ${error.message}`);
    if (args.failOnError) process.exitCode = 1;
  }
}

await main();
