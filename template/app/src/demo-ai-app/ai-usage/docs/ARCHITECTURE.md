# Architecture

## Bounded Context

AI usage control is a small bounded context around one synchronous operation:
generate a daily schedule. It separates policy from orchestration and adapters
without requiring persistence models to become domain entities.

| Layer          | Owns                                                              | Must not own                                |
| -------------- | ----------------------------------------------------------------- | ------------------------------------------- |
| Domain         | Validation, pricing arithmetic, accounting and recovery decisions | Prisma, Wasp, OpenAI, logging               |
| Application    | Use-case sequence and ports                                       | SQL, SDK-specific errors, framework context |
| Infrastructure | PostgreSQL transactions, OpenAI calls, structured logs            | Product policy decisions                    |
| Composition    | Authentication and dependency construction                        | Duplicated business rules                   |

Dependencies point inward: infrastructure implements application ports, and
the application coordinates domain behavior.

## Request Flow

```mermaid
sequenceDiagram
  participant Browser
  participant Action as Wasp action
  participant App as Generate schedule use case
  participant DB as PostgreSQL ledger
  participant AI as OpenAI

  Browser->>Action: tasks, hours, requestId
  Action->>App: authenticated input
  App->>App: validate, hash, prepare quote
  App->>DB: admit in Serializable transaction
  alt prior successful request
    DB-->>App: stored response replay
    App-->>Browser: same schedule
  else rejected
    DB-->>App: typed policy error
    App-->>Browser: no provider call
  else admitted
    DB-->>App: RESERVED call and budget/credit reservation
    App->>DB: claim provider start with stable attemptId
    DB-->>App: ownership granted
    App->>AI: exactly one owned provider attempt
    AI-->>App: result, usage, request metadata or error
    App->>DB: idempotent settlement transaction
    DB-->>App: terminal call state
    App-->>Browser: schedule or typed error
  end
```

### Admission Transaction

`PrismaAiUsageStore.admit` runs at Serializable isolation and uses the database
clock. In one transaction it:

1. recovers expired active calls for the same user and operation;
2. resolves an existing idempotency key as replay, in-progress, failed,
   unknown, or hash conflict;
3. checks the rolling rate and active-call limits;
4. creates or reads the user's UTC daily budget row;
5. verifies `spentMicros + reservedMicros + quote <= limitMicros`;
6. reserves one product credit when the subscription is not exempt;
7. reserves the quoted provider cost;
8. inserts an `AiCall` in `RESERVED` with the pricing snapshot and lease.

Serializable conflicts and unique-key races are retried a bounded number of
times. Exhaustion becomes a typed `TRANSACTION_CONFLICT` response.

### Provider Ownership

Admission does not itself permit the external call. The application creates one
stable `attemptId` and calls `claimProviderStart` before contacting OpenAI. The
claim transitions `RESERVED` to `PROVIDER_STARTED` and extends the lease.

The claim is idempotent only for the same call and attempt ID. This handles a
lost database acknowledgement: retrying the claim can recover ownership, while
a competing attempt cannot obtain it.

### Settlement

Only the recorded provider attempt may settle. The settlement transaction:

- validates the current state and equivalent retries;
- moves reserved provider cost to actual spent cost;
- charges or refunds the product credit according to the failure class;
- writes provider metadata and any cost overrun;
- stores the successful `GptResponse` in the same transaction;
- moves the call to a terminal state.

An identical settlement retry is a no-op. A conflicting terminal settlement is
an invariant violation.

## State Machine

| State              | Meaning                                             | Allowed next state                       | Expiry behavior                                                 |
| ------------------ | --------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------- |
| `RESERVED`         | Local admission committed; no provider owner exists | `PROVIDER_STARTED`, `FAILED`             | Refund credit, release budget, record pre-provider lease expiry |
| `PROVIDER_STARTED` | One attempt owns the provider call                  | `SUCCEEDED`, `FAILED`, `OUTCOME_UNKNOWN` | Charge reserved estimate and mark outcome unknown               |
| `SUCCEEDED`        | Valid response and actual usage settled             | None                                     | Terminal and replayable                                         |
| `FAILED`           | Known failure settled                               | None                                     | Terminal; a new request ID is required                          |
| `OUTCOME_UNKNOWN`  | Provider may have processed the call                | None                                     | Terminal; never automatically replay or refund                  |

The two active states distinguish work that certainly did not reach the
provider from work that may have incurred cost. Collapsing them would make safe
lease recovery impossible.

## Accounting Semantics

Money is stored as integer micro-US dollars. Admission reserves a conservative
maximum using the model and price snapshot persisted on the call. Settlement
uses reported uncached input, cached input, and completion tokens when the full
breakdown is available. Missing or inconsistent usage details retain a
conservative full-price estimate.

| Outcome                                 | Product credit | Provider budget                                      | Terminal state    |
| --------------------------------------- | -------------- | ---------------------------------------------------- | ----------------- |
| Valid schedule                          | Charged        | Actual reported cost, or estimate if usage is absent | `SUCCEEDED`       |
| Provider rate limit before processing   | Refunded       | Zero                                                 | `FAILED`          |
| Explicit rejection before processing    | Refunded       | Zero                                                 | `FAILED`          |
| Invalid output with reported usage      | Refunded       | Actual reported cost                                 | `FAILED`          |
| Timeout or ambiguous transport failure  | Charged        | Reserved estimate                                    | `OUTCOME_UNKNOWN` |
| Lease expires before provider ownership | Refunded       | Zero                                                 | `FAILED`          |
| Lease expires after provider ownership  | Charged        | Reserved estimate                                    | `OUTCOME_UNKNOWN` |

Provider cost and product credit are intentionally different ledgers. Invalid
output can cost the platform money while still refunding the user's product
credit.

## Idempotency And Limits

- The unique key is `(userId, operation, requestId)`.
- `requestHash` binds that key to canonical input. Reuse with different input is
  rejected.
- A settled success returns the stored response without provider execution.
- Active, failed, and unknown calls return typed conflicts rather than silently
  creating more work.
- Rate and concurrency limits are per user and operation.
- The UTC daily provider budget is shared across operations for one user.
- Paid subscriptions may bypass product credits but not provider budget, rate,
  or concurrency controls.
- Output allowance grows with task count and remains below the pinned model's
  output cap, so the maximum accepted request can represent the required
  subtasks.
- `OUTCOME_UNKNOWN` retains the browser request ID. Starting a new logical
  request requires explicit user confirmation because it may create a second
  provider charge.

## Recovery

Recovery is available through two paths using the same store method and domain
decision:

- admission recovers expired calls for the same user and operation;
- a PgBoss job scans expired active leases once per minute in bounded batches.

All recovery transitions use Serializable transactions and conditional updates,
so concurrent recovery workers cannot refund or charge the same reservation
twice.

## Observability Boundary

The use case emits lifecycle events through `AiTelemetry`; the structured-log
adapter hashes user IDs and strips undefined fields. Call ID is the trace key,
while request ID supports idempotency investigation. Provider HTTP request ID
and completion response ID are stored separately; provider errors preserve the
HTTP request ID when the SDK supplies one. Prompts and task text do not cross
the telemetry port.

Telemetry is best effort. `recordSafely` prevents logging failures from changing
the business outcome, credit balance, or provider budget.

## Admin Read Model

`getAdminAiUsage` is an admin-authorized, read-only projection over `AiCall`
and `AiBudget`. It calculates period summaries separately from table filters so
searching one user or status does not change the report-wide budget totals. The
projection returns correlation metadata, token counts, cost accounting, and
the persisted lifecycle timestamps. It deliberately excludes request hashes,
prompts, task content, stored responses, and provider payloads.

The `/admin/ai-usage` page renders the current ledger state. Its lifecycle view
is not a distributed trace: admission, provider ownership, and completion are
derived from the persisted call timestamps. Rejected requests that never pass
admission exist only in structured telemetry and are therefore not included in
the call count.
