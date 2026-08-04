import { readFile, writeFile } from "node:fs/promises";

const publicDirectory = new URL("../public/", import.meta.url);
const fallbackSiteUrl = "https://your-saas-app.com";
const clientEnvSiteUrl = await readClientSiteUrl();
const siteUrl = normalizeSiteUrl(
  process.env.REACT_APP_SITE_URL || clientEnvSiteUrl || fallbackSiteUrl,
);
const checkOnly = process.argv.includes("--check");
const skipLlms = process.argv.includes("--skip-llms");

const publicPages = [
  {
    path: "/",
    changeFrequency: "weekly",
    priority: "1.0",
    label: "Home",
    description: "Product features, examples, testimonials, and FAQ",
  },
  {
    path: "/pricing",
    changeFrequency: "monthly",
    priority: "0.8",
    label: "Pricing",
    description: "Subscription plans and credit packages",
  },
];

// Keep noindex UI routes crawlable so bots can read their robots meta tag.
// robots.txt is reserved for non-page resources that should not be crawled.
const blockedCrawlerPaths = ["/api/"];

const generatedFiles = new Map([
  ["sitemap.xml", createSitemap()],
  ["robots.txt", createRobots()],
  ["llms.txt", createLlmsIndex()],
]);
if (skipLlms) {
  generatedFiles.delete("llms.txt");
}

for (const [filename, content] of generatedFiles) {
  const fileUrl = new URL(filename, publicDirectory);
  if (checkOnly) {
    const currentContent = await readFile(fileUrl, "utf8");
    if (currentContent !== content) {
      throw new Error(
        `${filename} is stale. Run "npm run seo:generate" after changing SEO routes or REACT_APP_SITE_URL.`,
      );
    }
  } else {
    await writeFile(fileUrl, content);
  }
}

console.log(
  checkOnly
    ? "SEO public files match the route contract."
    : `Generated ${[...generatedFiles.keys()].join(", ")}.`,
);

function normalizeSiteUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" && url.hostname !== "localhost") {
    throw new Error("REACT_APP_SITE_URL must use HTTPS outside localhost.");
  }
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

async function readClientSiteUrl() {
  try {
    const envFile = await readFile(
      new URL("../.env.client", import.meta.url),
      "utf8",
    );
    const assignment = envFile
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.startsWith("REACT_APP_SITE_URL="));

    if (!assignment) {
      return undefined;
    }

    const value = assignment.slice("REACT_APP_SITE_URL=".length).trim();
    const matchingQuote =
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"));
    return matchingQuote ? value.slice(1, -1) : value;
  } catch (error) {
    if (error?.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

function absoluteUrl(path) {
  return new URL(path, `${siteUrl}/`).toString();
}

function createSitemap() {
  const urls = publicPages
    .map(
      (page) => `  <url>
    <loc>${escapeXml(absoluteUrl(page.path))}</loc>
    <changefreq>${page.changeFrequency}</changefreq>
    <priority>${page.priority}</priority>
  </url>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

function createRobots() {
  const disallowRules = blockedCrawlerPaths
    .map((path) => `Disallow: ${path}`)
    .join("\n");

  return `User-agent: *
Allow: /
${disallowRules}

Sitemap: ${absoluteUrl("/sitemap.xml")}
`;
}

function createLlmsIndex() {
  const links = publicPages
    .map(
      (page) =>
        `- [${page.label}](${absoluteUrl(page.path)}): ${page.description}`,
    )
    .join("\n");

  return `# Open SaaS

> Production-ready SaaS starter with authentication, payments, analytics, and AI features.

Open SaaS is a full-stack starter built with Wasp, React, Node.js, Prisma, and Astro.
Use the public pages below for product and pricing information. Authenticated application
routes are intentionally excluded because their content is user-specific.

## Core pages

${links}
`;
}

function escapeXml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
