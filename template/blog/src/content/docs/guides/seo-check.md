---
title: Blog SEO Audit Checker
description: A zero-dependency CLI that scans the blog's content collection for common technical SEO issues and suggests fixes.
---

The **Blog SEO Audit Checker** is a small, dependency-free script that scans every page in the content collection (`src/content/docs`) and reports common technical-SEO problems, with a concrete fix suggestion for each.

It complements the per-page SEO improvements (canonical, Open Graph, Twitter cards, `sitemap`, `robots.txt`, JSON-LD) by continuously guarding content quality as new posts and guides are added. See the [blog](/blog) for real-world examples of these patterns in action.

## What it checks

| Rule | Severity | What it verifies |
| --- | --- | --- |
| `title` | error | Frontmatter `title` is present (used as the page `<title>` and H1) |
| `description` | error | Frontmatter `description` is present (used for `meta` / `og:description` / `twitter:description`) |
| `h1` | warn | Body has no extra H1 — Starlight already renders `title` as the page H1 |
| `h2` | warn | At least one `##` subsection exists for document structure |
| `img-alt` | error | Every image has descriptive alt text (`![alt](src)`) |
| `internal-link` | warn | At least one internal/relative link exists for site interconnectivity |
| `canonical` | info/error | `astro.config.mjs` sets `site` so canonical / `og:url` are generated |

## How to run

```bash
# Human-readable report
npm run seo:check

# Machine-readable JSON (handy for CI dashboards)
node scripts/seo-check.mjs --json
```

## Exit codes

- `0` — no `error`-level issues (safe to merge / deploy)
- `1` — at least one `error`-level issue (e.g. missing `title`, missing `description`, image without `alt`, or `site` not configured)

Because `error` is the only failing severity, `warn` and `info` items surface improvements without blocking the build.

## Wiring into CI

Add a step to your workflow so content regressions are caught automatically:

```yaml
- name: Blog SEO audit
  run: npm run seo:check
```

## Design notes

- Parsing uses `gray-matter` (already a transitive dependency) — no new packages.
- Code fences (``` / ~~~) are stripped before scanning so example `#` headings, images, and links inside docs are not false positives.
- `canonical` only emits an `info` when `site` is still the placeholder domain, since the real domain is set at deploy time.
