# Repository Guidelines

## Project Structure

This repository contains the Open SaaS interview starter plus upstream Open SaaS assets.

- `template/app/` - Wasp full-stack application: `src/client`, `src/server`, `src/shared`, feature modules, Prisma schema, and public assets.
- `template/blog/` - Astro blog and documentation source.
- `template/e2e-tests/` - Playwright end-to-end tests and test utilities.
- `opensaas-sh/app_diff/` - versioned differences between the template and the demo app.
- `opensaas-sh/blog/` - deployed documentation and blog content.
- `tools/` - helper scripts for running the development Wasp CLI and regenerating app diffs.

Generated directories such as `template/app/.wasp/`, build output, and locally generated derived apps are not source directories and should not be committed.

## Development Commands

Run repository quality checks from the root:

```sh
npm run lint            # ESLint for JavaScript and TypeScript
npm run prettier:check  # Verify Prettier formatting
npm run prettier:format # Format supported files
```

Run the template app from `template/app/`, using the repository's development Wasp wrapper:

```sh
../../tools/wasp db start
SKIP_EMAIL_VERIFICATION_IN_DEV=true ../../tools/wasp start
```

Run end-to-end tests from `template/e2e-tests/` after installing dependencies and starting the app and database:

```sh
npm install
npm run local:e2e:start
```

Use `./tools/patch.sh` and `./tools/diff.sh` when updating the derived OpenSaaS.sh application.

## Coding Style

Use two spaces, UTF-8, LF line endings, double quotes, semicolons, and trailing commas. Prettier also organizes imports and Tailwind classes. Prefer descriptive PascalCase React/component filenames and camelCase functions and variables. Keep changes aligned with the existing Wasp, React, Prisma, Astro, and shell patterns.

## Testing Guidelines

Browser workflows are covered by Playwright. Add or update tests in `template/e2e-tests/tests/` whenever template behavior changes; use the existing `*.spec.ts` naming pattern. Payment and authentication tests may require Stripe CLI setup and `SKIP_EMAIL_VERIFICATION_IN_DEV=true`. There is currently no standalone root unit-test suite.

## Commits and Pull Requests

History uses short imperative subjects, such as `Create public Open SaaS interview starter`. Keep commits focused and write PR descriptions that explain the change, alternatives considered, and testing performed. Link the related issue with `Fixes #<number>` when applicable. Use the PR checklist to update e2e tests, `opensaas-sh/app_diff/`, and documentation when affected. Add screenshots or recordings for visible UI changes.

## Agent Notes

Read `template/app/AGENTS.md` before changing the Wasp template. Do not edit generated `.wasp` output; edit template sources, then regenerate diffs or derived files using the provided tools.
