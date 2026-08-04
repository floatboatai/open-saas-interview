# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repo overview

This is the **Open SaaS** template repo — a Floatboat interview fork of [wasp-lang/open-saas](https://github.com/wasp-lang/open-saas). It has two main parts:

- `template/` — the actual Open SaaS template. This is what `wasp new -t saas` pulls down to create a new app. Almost all interview/development work happens in **`template/app/`**.
- `opensaas-sh/` — the app deployed to opensaas.sh (demo app + docs/blog built with Astro Starlight). It's the template plus small tweaks, kept in sync via `tools/dope.sh` diffs (`opensaas-sh/app_diff/`) rather than versioning full app code in git. Only touch this if asked to update the demo app or docs.

The rest of this guide focuses on `template/app/`, the Wasp full-stack app.

## Critical: consult the docs before working

This project moves fast and the framework (Wasp) and template conventions are not fully captured in training data. Before doing any nontrivial work in `template/app/`:

1. Fetch the Open SaaS docs map: https://docs.opensaas.sh/llms.txt (raw markdown URLs for every doc section).
2. Fetch the specific guide(s) relevant to the task from the raw `raw.githubusercontent.com` URLs (not the HTML page URLs).
3. If the Open SaaS docs don't cover something (e.g. core Wasp mechanics), check the Wasp docs map: https://wasp.sh/llms.txt

This behavior is also encoded as agent skills in `template/app/.agents/skills/` (mirrored at `template/app/.claude/skills/`) — `getting-started`, `guided-tour`, `add-wasp-skills`.

## Commands

All commands below assume you're in `template/app/` unless noted.

### Running the app (Wasp)

```bash
wasp start db      # start local Postgres (leave running, separate terminal)
wasp db migrate-dev # after schema.prisma changes, or first run
wasp start          # start the dev server (leave running)
wasp db seed         # seed DB via seeds configured in main.wasp.ts (fake users)
```

Requires `.env.client` and `.env.server` (copy from `.env.client.example` / `.env.server.example`).

If working in this monorepo (not a `wasp new`-generated app) and the in-development Wasp CLI is needed, use `./tools/wasp <command>` instead of a globally installed `wasp`.

### Linting & formatting (run from repo root)

```bash
npm run lint             # eslint .
npm run lint:fix
npm run prettier:check   # prettier --check
npm run prettier:format  # prettier --write
```

Both run in CI. There is no root-level `test` script — tests live in `template/e2e-tests/`.

### E2E tests (Playwright, in `template/e2e-tests/`)

```bash
cd template/e2e-tests && npm install
# in the app dir: wasp db start
# in another terminal, start the app skipping email verification (required or tests hang):
cd template/app && SKIP_EMAIL_VERIFICATION_IN_DEV=true wasp start
# Stripe integration must be configured (Stripe CLI logged in) before running e2e tests.
cd template/e2e-tests && npm run local:e2e:start        # interactive Playwright UI mode
npm run e2e:playwright                                   # headless run
```

To run a single test file, use Playwright directly: `npx playwright test tests/<file>.spec.ts` (from `template/e2e-tests`).

### Unit tests

`vitest` is a devDependency of `template/app`; use standard `npx vitest` / `npx vitest run <path>` from within `template/app` for unit tests co-located with source.

## Architecture

### Wasp: config-as-TypeScript, not the old `.wasp` DSL

This template uses Wasp's newer TypeScript spec API (`@wasp.sh/spec`), **not** the legacy `main.wasp` config-file DSL. Key files:

- `template/app/main.wasp.ts` — the app's root spec. Declares app metadata, auth config, DB seeds, the root client component, and the email sender, then composes per-feature `Spec` arrays (imported from each feature module) into one `spec: [...]` array.
- Each feature under `src/<feature>/` exports its own `<feature>.wasp.ts` (e.g. `src/auth/auth.wasp.ts`, `src/payment/payment.wasp.ts`, `src/demo-ai-app/demo-ai-app.wasp.ts`, `src/admin/admin.wasp.ts`, `src/analytics/analytics.wasp.ts`, `src/file-upload/file-upload.wasp.ts`, `src/user/user.wasp.ts`) defining that feature's `route`/`page`/`query`/`action`/`api` declarations as a typed `Spec` array, built with helpers from `@wasp.sh/spec`.
- Components, operations (queries/actions), and pages referenced from a `.wasp.ts` file are imported `with { type: "ref" }` — Wasp resolves these into its generated SDK rather than importing the runtime module directly.
- `query`/`action` declarations list the Prisma `entities` they touch (e.g. `action(createTask, { entities: ["Task"] })`), which is how Wasp wires up automatic cache invalidation on the client.

**When adding a new feature or route**, follow this pattern: put backend operations in `operations.ts` inside the feature directory, declare routes/queries/actions in that feature's `<feature>.wasp.ts`, and import/append the feature's `Spec` into `main.wasp.ts`'s `spec` array.

### Data model

`template/app/schema.prisma` is the single Prisma schema (Postgres). Core models: `User` (auth + subscription/credits fields), `GptResponse`/`Task` (demo AI app), `File` (S3 uploads), `ContactFormMessage`, and `DailyStats`/`PageViewSource`/`Logs` (analytics/admin dashboard). After editing this file, run `wasp db migrate-dev`.

### Payments: pluggable processor abstraction

`src/payment/paymentProcessor.ts` defines a `PaymentProcessor` interface (checkout session creation, customer portal URL, webhook handling, revenue fetch) implemented separately for Stripe (`src/payment/stripe/`), Lemon Squeezy (`src/payment/lemonSqueezy/`), and Polar (`src/payment/polar/`). Exactly one implementation is active at a time via the `paymentProcessor` export — switching processors means changing that one export and deleting the unused implementation directories. Plans/pricing live in `src/payment/plans.ts` and `paymentProcessorPlans.ts`.

### Auth

`src/auth/auth.wasp.ts` configures Wasp's built-in auth (`authConfig`) — email auth is enabled by default; Google/GitHub/Discord/username-password methods are present but commented out (see the file for how to enable one — email and usernameAndPassword are mutually exclusive). Email-specific pages/emails live in `src/auth/email-and-pass/`.

### Other feature modules under `src/`

- `admin/` — admin dashboard (dashboards, layout, elements), gated by the `isAdmin` User flag / `ADMIN_EMAILS` env var.
- `analytics/` — pluggable analytics providers (Plausible/Google Analytics) under `analytics/providers/`.
- `demo-ai-app/` — example OpenAI function-calling integration plus a simple Task CRUD demo.
- `file-upload/` — S3-backed uploads.
- `landing-page/` — the marketing page (statically prerendered, see `route(..., { prerender: true })` in `main.wasp.ts`).
- `server/` — cross-cutting server config (`emailSender.wasp.ts`, DB seed scripts in `server/scripts/`).
- `client/` — root `App` component, shared client components/hooks/icons.
- `shared/` — code shared across client and server.

### Node/tooling versions

Node version is pinned in `.nvmrc` — note the comment there: it is **not** the only place the version is specified, so grep for other occurrences (e.g. CI workflows, Dockerfiles) if bumping it.
