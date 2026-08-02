# Testing Strategy

## Test Layers

| Layer                   | Test file                                                      | Guarantees                                                                                              |
| ----------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Domain                  | `domain/aiUsagePolicy.server.test.ts`                          | Canonical hashing, input limits, money rounding, UTC periods, recovery and settlement policy            |
| Client policy           | `domain/clientRequestPolicy.server.test.ts`                    | Request-ID retention for in-progress, uncertain, and unknown outcomes                                   |
| Wasp action             | `../operations.server.test.ts`                                 | Authentication, bounded task loading, use-case wiring, and typed HTTP error metadata                    |
| Application             | `application/generateSchedule.server.test.ts`                  | Admission-to-settlement sequence, replay, provider failure classes, retry identity, telemetry isolation |
| Provider adapter        | `infrastructure/openAiScheduleProvider.server.test.ts`         | Pinned quote, forced tool output, usage extraction, safe and ambiguous SDK errors                       |
| Persistence integration | `infrastructure/prismaAiUsageStore.integration.server.test.ts` | Real PostgreSQL transactions, races, budget and credit atomicity, exact retries, recovery               |
| Telemetry adapter       | `infrastructure/structuredAiTelemetry.server.test.ts`          | Correlation, redaction, and event severity                                                              |
| Test safety             | `infrastructure/testDatabaseSafety.server.test.ts`             | Strict disposable database naming and explicit reset confirmation                                       |
| Documentation contract  | `documentation.server.test.ts`                                 | Required docs, indexed links, documented schema states, documented telemetry events                     |
| Admin read model        | `adminOperations.server.test.ts`                               | Admin authorization, UTC periods, summary accounting, filters, pagination, metadata-only output         |

Mocks are appropriate at application and provider boundaries. They are not
sufficient for Serializable isolation, unique-key races, conditional updates,
or atomic credit/budget behavior, so those cases use real PostgreSQL.

## Database Safety

Integration tests delete rows from `GptResponse`, `AiCall`, `AiBudget`, and
`User`. The suite refuses to start unless the database name parsed from
`DATABASE_URL` ends in `_test` or `-test` (or is exactly `test`) and
`AI_USAGE_TEST_DATABASE_RESET=confirm-reset` is explicitly set.

Use a disposable database with the current migration applied. Never point the
suite at a development, staging, or production database merely because it is
locally reachable.

## Commands

From `template/app`, with a disposable PostgreSQL database:

```bash
AI_USAGE_TEST_DATABASE_RESET=confirm-reset \
  DATABASE_URL=postgresql://user@localhost:5432/open_saas_test \
  npx prisma migrate deploy --schema schema.prisma

AI_USAGE_TEST_DATABASE_RESET=confirm-reset \
  DATABASE_URL=postgresql://user@localhost:5432/open_saas_test \
  npm run test:server
```

From the repository root, run static checks:

```bash
npm run lint
npm run prettier:check
./template/app/node_modules/.bin/tsc \
  -p template/app/tsconfig.src.json --noEmit
DATABASE_URL=postgresql://user@localhost:5432/open_saas_test \
  ./template/app/node_modules/.bin/prisma validate \
  --schema template/app/schema.prisma
```

Run `wasp compile` from `template/app` when Wasp is installed. At the last
review, production build also rejects the host template's development-only
`Dummy` email sender. That repository-level configuration is not an AI module
regression; recheck it only when the host email configuration changes.

The repository's `tools/wasp` wrapper follows Wasp `main`, which can move ahead
of the version declared by the app. Use a CLI version accepted by
`main.wasp.ts`. If that CLI requires newer host dependency ranges, keep any
temporary compatibility adjustment out of this feature's submitted diff.

## Required Cases For Future Changes

Add tests according to the behavior changed:

| Change                           | Minimum proof                                                   |
| -------------------------------- | --------------------------------------------------------------- |
| Admission policy                 | Domain unit test and PostgreSQL integration test                |
| Transaction or unique constraint | Competing real PostgreSQL operations                            |
| New failure class                | Application orchestration, accounting, and telemetry assertions |
| Provider SDK behavior            | Adapter test with a typed fake client result/error              |
| State transition                 | Domain decision plus persistence integration test               |
| Idempotency behavior             | Same-input replay and different-input conflict                  |
| Recovery behavior                | Pre-provider and post-provider expiry cases                     |
| New telemetry event              | Adapter redaction/severity test and runbook update              |
| Admin projection or filter       | Authorization, aggregate calculation, and pagination tests      |
| Browser request-ID behavior      | Component or end-to-end test                                    |

## Review Checklist

- Does any path call the provider before admission commits?
- Can an acknowledgement failure issue a second provider call?
- Are credit and provider-cost semantics tested separately?
- Does an ambiguous outcome avoid an automatic refund?
- Does success settlement store the response atomically?
- Are retries identical and conflicting retries rejected?
- Do concurrency tests use independent database clients or overlapping
  promises rather than sequential calls?
- Can telemetry fail without changing the business result?
- Are prompts, task text, raw user IDs, and secrets absent from logs?
- Were the relevant documents updated with the code and tests?
