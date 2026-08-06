# PR: Add atomic AI cost and abuse controls

## Summary

This PR replaces the demo scheduler's check-then-call flow with a database-backed control plane for `generateGptResponse`:

- atomically admits attempts, Provider dispatch quota, user/global concurrency, and credits;
- binds an idempotency key to stable client input while separately hashing the frozen execution snapshot;
- calls the Provider at most once for an admitted invocation and disables OpenAI SDK retries;
- atomically finalizes response, invocation, attempt, and credit state;
- reaps expired work without redispatching unknown Provider outcomes;
- records bounded attempt history and suppression buckets for flood traffic;
- exposes owner/admin invocation status queries and an internal deployment-readiness probe;
- protects User deletion with `Restrict` FKs and an admin-only, locked transactional Action.

## Why this design

The existing action checked credits before a remote call and deducted them afterwards. Two concurrent requests could both pass the check, and transport retries or lost acknowledgements could duplicate cost. A process-local limiter cannot close those races across multiple application instances.

The new admission transaction takes PostgreSQL advisory locks in a fixed user-to-global order and records `RUNNING` plus the dispatch timestamp before network I/O. The network call never holds a database transaction. Terminal finalizers use row locks, CAS invariants, and short transactions so response and credit state converge together.

Two hashes intentionally have different responsibilities:

- `idempotencyPayloadHash` covers stable client-owned input (`operation + hours`) so a retry remains valid after tasks or deployment config change;
- `executionSnapshotHash` covers the frozen tasks, prompt/tool versions, model, and generation limits for execution auditability.

`OUTCOME_UNKNOWN` is terminal and is never automatically retried: availability is traded for a provable upper bound on duplicate Provider cost.

## Safety and deployment

- `AI_EXPECTED_CONFIG_FINGERPRINT` prevents nodes with different model, limit, timeout, or HMAC configuration from entering the active traffic pool.
- `GET /internal/ai-readiness` returns 200 only when build identity, config fingerprint, and all validated database CHECK constraints are present; otherwise it returns 503 with `Cache-Control: no-store`.
- The Compose deployment marks the Wasp service healthy only after that endpoint returns 2xx, and its documented startup uses `docker compose up --wait`; a merely running container cannot pass the gate.
- `npm run db:ai-control:safety:migrate` is idempotent and runs both install and verification SQL. It fails on negative existing credits instead of silently repairing product data.
- Deploy in this order: disable AI traffic, deploy schema/code, run the safety migration, confirm readiness for every new-build node, route only to the homogeneous ready pool, then enable AI operations.
- The production build uses SendGrid because Wasp deliberately rejects `Dummy`; deployment still requires a valid API key and verified sender.

## TDD and verification

Red tests were written first for the Wasp error envelope, admin status authorization, readiness, User deletion, safety SQL verification, flood/window/subscription/retention boundaries, and finalizer fault seams. Runtime Red checks additionally exposed the required third Wasp custom-API context parameter and a production-build-only test signature mismatch.

Final Green evidence on 2026-08-07:

- unit/contract: 13 files, 79 tests;
- PostgreSQL 16.14 integration: 3 files, 25 tests, two independent connections;
- AI-scoped TypeScript: exit 0;
- ESLint: exit 0 with no warnings;
- scoped Prettier and `git diff --check`: exit 0;
- safety SQL install + verify: exit 0 twice on `awai_pr_ai_control_test`;
- Wasp 0.25 / Node 24.19 production build: exit 0;
- deterministic Playwright: 4 tests on fresh `awai_e2e_ai_control_test`, covering HTTP 200/402/409/422/429/503, replay, conflict, key lifecycle, and Provider dispatch counts;
- no real OpenAI or Stripe account was used for AI correctness tests.

The first cold Playwright run on a Windows bind mount exposed that API readiness can be healthy while Vite SSR is still too slow to serve `/demo-app` within the 90-second test budget. The unchanged suite then ran against the same AI-only worktree copied to a Docker Linux named volume; readiness stayed strict and the final run passed 4/4.

## Review guide

1. Start with `service.ts` for orchestration and error contracts.
2. Review `prismaRepository.ts` for locks, admission, finalizers, recovery, retention, and controlled deletion.
3. Compare `schema.prisma` with `install-safety-contract.sql` and `verify-safety-contract.sql`.
4. Review `clientIdempotency.ts` with the generated Wasp envelope behavior.
5. Run the Docker-backed Playwright instructions in `template/e2e-tests/README.md`.

## Known limits and follow-up

- This PR controls `generateGptResponse`; a reusable multi-operation AI gateway remains follow-up work.
- Costs are bounded by dispatch/token limits and logged token usage, but the Provider remains authoritative for final billing.
- Attempt retention is batched rather than partitioned; partitioning is appropriate only after production volume warrants it.
- The internal readiness endpoint must be connected to the actual load balancer/orchestrator health check in each deployment environment.
- Controlled deletion owns only AI records; other domain records with restrictive User FKs must be cleaned by their own account-lifecycle services before the transaction can succeed.
- `npm ci` reports 13 transitive dependency advisories (7 moderate, 6 high); this PR does not apply an unreviewed breaking `npm audit fix --force`.
- Repository-wide Prettier has unrelated historical failures, so the formatting gate is intentionally scoped to this feature and its documents.

## Commit evidence

- Base commit: `22c2013197475e483b282c26a07c100187a52575`.
- Final PR commit: use the immutable commit linked by this PR; the PR body records the exact pushed SHA after commit creation.
