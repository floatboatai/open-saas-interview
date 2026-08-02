# AI Scheduling Usage Controls

This bounded context protects synchronous AI schedule generation from duplicate
requests, concurrent abuse, credit loss, and unbounded provider spend. Its core
invariant is:

> No provider call starts until idempotency, rate, concurrency, product credit,
> and provider budget admission commit in one PostgreSQL transaction.

## Read Order

Read only what the task needs, in this order:

1. [Chinese code guide](docs/CODE_GUIDE.zh-CN.md) for a package-by-package and
   file-by-file walkthrough from a Java developer's perspective.
2. [Maintainer context](docs/CONTEXT.md) for scope, invariants, file ownership,
   and known gaps.
3. [Architecture](docs/ARCHITECTURE.md) for request flow, state transitions,
   transaction boundaries, and failure semantics.
4. [Decisions](docs/DECISIONS.md) before changing persistence, billing,
   provider ownership, or layering.
5. [Runbook](docs/RUNBOOK.md) for telemetry, database inspection, and incident
   handling.
6. [Testing](docs/TESTING.md) for the test matrix and verification commands.

AI coding tools must also follow [AGENTS.md](AGENTS.md), which defines the
module-specific handoff and documentation update contract.

## Boundaries

- `domain/` owns validation, pricing arithmetic, settlement accounting, and
  lease-recovery decisions. It has no Wasp, Prisma, or OpenAI dependency.
- `application/` coordinates the use case through ports. It owns orchestration,
  not storage or provider details.
- `infrastructure/` implements PostgreSQL, OpenAI, and structured telemetry
  adapters.
- `adminOperations.ts` exposes a read-only, admin-authorized ledger projection;
  the admin dashboard renders it without changing accounting state.
- `operations.ts` and `recoverStaleAiCalls.ts` are the Wasp composition roots.

This is deliberately DDD-lite: domain rules are isolated without mirroring the
entire application in persistence entities or adding framework-heavy layers.

## Sources Of Truth

Documentation explains intent. Code and executable tests define current
behavior:

| Fact                                             | Canonical source                           |
| ------------------------------------------------ | ------------------------------------------ |
| Limits, leases, budget period, operation name    | `domain/aiUsagePolicy.ts`                  |
| Call states and settlement accounting            | `domain/aiCall.ts`, `schema.prisma`        |
| Port contracts and telemetry event names         | `application/ports.ts`                     |
| Request orchestration and failure mapping        | `application/generateSchedule.ts`          |
| Model, pricing snapshot, prompt, provider errors | `infrastructure/openAiScheduleProvider.ts` |
| Atomic admission, settlement, replay, recovery   | `infrastructure/prismaAiUsageStore.ts`     |
| Persistent schema                                | `schema.prisma` and the migration patch    |
| Supported behavior                               | `*.server.test.ts`                         |

Do not copy live limit or price values into new documents. Link to the owning
source so a future change has one authoritative value.

## Documentation Contract

Every behavior change must update the corresponding code, tests, and document
in the same change:

| Change                                 | Required documentation                              |
| -------------------------------------- | --------------------------------------------------- |
| State or settlement semantics          | `ARCHITECTURE.md`, `DECISIONS.md`, `RUNBOOK.md`     |
| Limit, model, or price policy          | `CONTEXT.md`, and an ADR when the rationale changes |
| Telemetry event or incident behavior   | `RUNBOOK.md`                                        |
| Admin projection or dashboard field    | `CONTEXT.md`, `ARCHITECTURE.md`, `RUNBOOK.md`       |
| New adapter or dependency              | `ARCHITECTURE.md`, `DECISIONS.md`                   |
| New test layer or verification command | `TESTING.md`                                        |
| New limitation or completed follow-up  | `CONTEXT.md`                                        |

The server test suite includes a documentation contract test. It verifies that
the index remains complete and that schema states and telemetry events are
represented in the operational documentation.
