# Maintainer Context

## Purpose

The demo AI scheduler originally called OpenAI directly and decremented a user
credit around the request. That left duplicate clicks, concurrent requests,
provider timeouts, database failures, and daily spend insufficiently defined.

This module turns generation into a metered operation with explicit admission,
provider ownership, settlement, replay, recovery, and telemetry semantics.

## Current Scope

The implementation currently provides:

- canonical request validation and hashing;
- idempotency scoped by user, operation, and request ID;
- per-user, per-operation rolling rate and active-call limits;
- product-credit reservation for users without a credit-exempt subscription;
- a shared per-user UTC daily provider-cost budget;
- maximum-cost reservation before the provider call;
- task-count-aware output reservations within the pinned model limit;
- one stable attempt ID that claims provider ownership;
- success, safe-failure, billed-failure, and unknown-outcome settlement;
- cached-input-aware provider cost calculation with conservative fallback;
- separate provider HTTP request and completion response correlation IDs;
- provider rate-limit classification and retry-delay propagation;
- replay of a successfully settled response;
- inline and scheduled recovery of expired leases;
- structured, privacy-conscious lifecycle telemetry;
- an admin-only usage console for period summaries, budget utilization, call
  filtering, and read-only lifecycle inspection;
- browser-session reuse of the idempotency key while one request is active,
  including explicit confirmation before abandoning an unknown outcome.

## Invariants To Preserve

1. Admission commits before provider execution.
2. Only the attempt recorded on the call may execute and settle it.
3. The response, call state, credit, and budget settle atomically.
4. A known pre-processing rejection may refund; an ambiguous provider outcome
   may not.
5. A successful database settlement failure is not reclassified as a provider
   failure.
6. Exact retries replay or report the existing state; they do not consume a
   second credit or issue a second provider call.
7. Database time governs leases, rate windows, and UTC budget periods.
8. Prompts and task text never enter telemetry.

## File Map

| Area                 | Files                                                                          | Responsibility                                                  |
| -------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Domain               | `domain/aiCall.ts`, `domain/aiUsagePolicy.ts`, `domain/clientRequestPolicy.ts` | Pure policy, state decisions, money arithmetic, validation      |
| Application          | `application/ports.ts`, `application/generateSchedule.ts`                      | Use-case orchestration and dependency contracts                 |
| Persistence          | `infrastructure/prismaAiUsageStore.ts`                                         | Serializable admission, ownership, settlement, replay, recovery |
| Provider             | `infrastructure/openAiScheduleProvider.ts`, `.server.ts`                       | Quote preparation, pinned model call, error normalization       |
| Telemetry            | `infrastructure/structuredAiTelemetry.ts`                                      | Safe structured event output and user-key hashing               |
| Wasp integration     | `../operations.ts`, `../recoverStaleAiCalls.ts`, `../demo-ai-app.wasp.ts`      | Authentication, composition, scheduled recovery                 |
| Browser integration  | `../DemoAppPage.tsx`                                                           | Active request ID lifecycle                                     |
| Admin read model     | `adminOperations.ts`, `adminTypes.ts`                                          | Authorized summaries and metadata-only call projection          |
| Admin presentation   | `../../../admin/dashboards/ai-usage/`                                          | Filters, ledger table, budget view, lifecycle detail            |
| Persistence contract | `../../../../schema.prisma`, migration patch                                   | `AiCall`, `AiBudget`, and response relation                     |

## Known Limitations

- There is no provider reconciliation workflow for `OUTCOME_UNKNOWN`. The
  reservation is charged conservatively and an operator must compare provider
  records using the captured request/response IDs before any correction.
- The repository provides a read-only admin dashboard, but no alert delivery,
  metrics backend, or persisted event timeline.
- The daily budget is an application policy constant, not an admin-configurable
  plan or tenant setting.
- Budget, rate, and concurrency controls are account-scoped. There is no global
  provider spend cap, signup-abuse control, or distributed provider circuit
  breaker for multi-account attacks.
- The browser idempotency key survives component rerenders and page reloads in
  the same tab, but clearing session storage starts a new logical request.
- Scheduled recovery runs once per minute. Admission also recovers expired work
  for the same user and operation so a stale lease does not block the next call.
- Generation remains synchronous because the page waits for the result. PgBoss
  is used for recovery, not as the provider execution queue.
- The current provider adapter supports one pinned OpenAI model and pricing
  snapshot. Adding model selection requires a pricing/versioning decision.
- No operator-facing reconciliation UI or supported manual adjustment command
  exists. Direct database edits are intentionally not part of the runbook.
- The host template currently configures Wasp's development-only `Dummy` email
  sender. Wasp production build rejects that repository-level configuration;
  do not classify it as an AI usage-control regression unless the host
  configuration has changed.
- The repository's Wasp wrapper tracks `main` and can be newer than the version
  accepted by this app. Framework validation must use a compatible CLI; any
  host dependency alignment belongs in separate repository maintenance.

## Safe Next Steps

The next useful increments, in priority order, are:

1. Add a global provider budget and distributed circuit breaker without
   weakening the per-user transactional admission boundary.
2. Add provider-side reconciliation for ambiguous outcomes, with an auditable
   adjustment record instead of mutating ledger values in place.
3. Export the documented telemetry to the deployment's metrics and alerting
   system; keep the current dashboard as the ledger view rather than treating
   it as an alerting backend.
4. Move budget and rate policy to explicit plan or tenant configuration while
   preserving the same transactional admission boundary.
5. Add end-to-end coverage for browser request-ID reuse and user-visible retry
   messages.
6. Consider queued generation only when product behavior becomes asynchronous
   or provider throughput must scale independently.

## Context Reset Checklist

When starting with no conversation history:

1. Read this file, then `ARCHITECTURE.md`.
2. Inspect `git status` and the relevant diff; never assume the documents prove
   what is currently in the worktree.
3. Read the canonical source listed in `README.md` for the behavior being
   changed.
4. Read the closest unit or integration test before editing.
5. Run the narrow test first, then the full checks in `TESTING.md`.
6. Update this file if scope, limitations, or next steps changed.

Last documentation review: 2026-08-01. Verification results belong in the task
handoff, not as permanent claims in this document.
