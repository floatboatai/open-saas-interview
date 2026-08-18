# Starlight Starter Kit: Basics

[![Built with Starlight](https://astro.badg.es/v2/built-with-starlight/tiny.svg)](https://starlight.astro.build)

```
npm create astro@latest -- --template starlight
```

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz.svg)](https://stackblitz.com/github/withastro/starlight/tree/main/examples/basics)
[![Open with CodeSandbox](https://assets.codesandbox.io/github/button-edit-lime.svg)](https://codesandbox.io/p/sandbox/github/withastro/starlight/tree/main/examples/basics)

> 🧑‍🚀 **Seasoned astronaut?** Delete this file. Have fun!

## 🚀 Project Structure

Inside of your Astro + Starlight project, you'll see the following folders and files:

```
.
├── public/
├── scripts/
│   ├── notify-indexnow.mjs   # post-deploy: submit changed URLs
│   └── seo-audit.mjs         # build gate: audit the generated HTML
├── src/
│   ├── assets/
│   ├── components/
│   │   └── Head.astro        # canonical, social cards, JSON-LD
│   ├── content/
│   │   ├── docs/
│   │   └── config.ts         # frontmatter contract (description, draft, ...)
│   ├── pages/
│   │   ├── [key].txt.ts      # IndexNow ownership key
│   │   └── robots.txt.ts
│   ├── seo/
│   └── env.d.ts
├── astro.config.mjs
├── package.json
└── tsconfig.json
```

Starlight looks for `.md` or `.mdx` files in the `src/content/docs/` directory. Each file is exposed as a route based on its file name.

Images can be added to `src/assets/` and embedded in Markdown with a relative link.

Static assets, like favicons, can be placed in the `public/` directory.

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm install`             | Installs dependencies                            |
| `npm run dev`             | Starts local dev server at `localhost:4321`      |
| `npm run build`           | Build your production site to `./dist/`          |
| `npm run preview`         | Preview your build locally, before deploying     |
| `npm run astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `npm run astro -- --help` | Get help using the Astro CLI                     |
| `npm run seo:audit`       | Audit `./dist/` for SEO regressions              |
| `npm run seo:notify`      | Submit changed URLs to IndexNow after a deploy   |

## 🔎 SEO publishing pipeline

Publishing a post is a single action — add a Markdown file — and everything a
search engine needs is derived from its frontmatter at build time.

### 1. The frontmatter contract

`src/content/config.ts` extends Starlight's schema with the fields the pipeline
reads. Invalid values fail the build rather than silently degrading a page:

| Field          | Purpose                                                                     |
| :------------- | :-------------------------------------------------------------------------- |
| `description`  | Search snippet, `og:description` and JSON-LD description. **Write one.**     |
| `updatedDate`  | Drives `<lastmod>` in the sitemap and `dateModified` in the structured data. |
| `draft`        | Keeps a post out of production builds (and therefore out of the sitemap).    |
| `noindex`      | Publishes a page but hides it from search results.                           |
| `canonicalUrl` | Points a syndicated post back at the original publication.                   |

### 2. What the build derives

- **Canonical URL** per page, absolute, overridable via `canonicalUrl`.
- **Social cards**: Open Graph and Twitter tags, including `article:published_time`,
  `article:modified_time`, `article:tag` and the banner image as `og:image`.
- **Structured data**: one `@graph` block per page wiring together `Organization`,
  `WebSite`, `BlogPosting` and `BreadcrumbList`.
- **Sitemap** with `lastmod`/`priority`, excluding drafts, `noindex` pages and
  tag/author listings (which stay crawlable, just not sitemap entries).
- **`robots.txt`** pointing at the sitemap — and disallowing everything on
  non-production deployments.

### 3. The audit gate

`npm run build` ends with `npm run seo:audit`, which parses the generated HTML
and fails on missing canonicals, missing or duplicated meta descriptions,
relative `og:image`s, invalid JSON-LD and sitemap entries that were never built.
Soft signals (over-long titles, missing `alt` text, multiple `<h1>`s) are
reported as warnings; `--strict` promotes them to errors.

### 4. Post-deploy notification

`npm run seo:notify` diffs the freshly built sitemap against the previous
deploy's snapshot and submits only the changed URLs to
[IndexNow](https://www.indexnow.org/) (Bing, Yandex, Seznam, Naver — Google does
not participate). It is a no-op unless `INDEXNOW_KEY` is set, and a failed
submission never fails a deploy that already shipped.

See `.github/workflows-disabled/blog-seo-pipeline.yml` for a reference CI wiring.

### Environment variables

| Variable               | Effect                                                                    |
| :--------------------- | :------------------------------------------------------------------------ |
| `PUBLIC_SITE_URL`      | Origin used for canonicals, sitemap and OG URLs. Defaults to the config.   |
| `PUBLIC_SEO_INDEXABLE` | `false` blocks crawlers and skips notification. Inferred from `CONTEXT`.   |
| `INDEXNOW_KEY`         | Enables IndexNow and serves the ownership key at `/<key>.txt`.             |

## 👀 Want to learn more?

Check out [Starlight’s docs](https://starlight.astro.build/), read [the Astro documentation](https://docs.astro.build), or jump into the [Astro Discord server](https://astro.build/chat).
