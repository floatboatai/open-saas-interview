# AI Scheduling Usage Controls

This bounded context protects synchronous AI schedule generation from duplicate
requests, concurrent abuse, credit loss, and unbounded provider spend. Its core
invariant is:

> No provider call starts until idempotency, rate, concurrency, product credit,
> and provider budget admission commit in one PostgreSQL transaction.

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the request flow, the call
state machine, transaction boundaries, and failure semantics.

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
