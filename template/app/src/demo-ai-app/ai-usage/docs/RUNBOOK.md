# Operations Runbook

## Scope

Use this runbook for the AI schedule generation ledger, not for general OpenAI
or PostgreSQL incidents. Preserve evidence before changing any data. There is no
supported manual ledger mutation command in this implementation.

## Lifecycle Signals

All events are JSON records emitted by the `ai-usage-control` component. The
call ID is the trace key. `userKey` is a one-way hash; raw user IDs and request
content are not logged.

| Event                          | Level      | Meaning                                    | Initial action                                      |
| ------------------------------ | ---------- | ------------------------------------------ | --------------------------------------------------- |
| `ai.call.admitted`             | info       | Credit and budget reservation committed    | None                                                |
| `ai.call.replayed`             | info       | A prior success was returned               | Check only if replay volume is unexpected           |
| `ai.call.rejected`             | warn       | Admission policy rejected the request      | Group by `errorCode` and inspect spikes             |
| `ai.provider.started`          | info       | One attempt owns the provider call         | Correlate with a terminal event                     |
| `ai.call.succeeded`            | info       | Response and cost settled                  | Watch latency, tokens, and overrun                  |
| `ai.call.failed`               | warn       | Known provider or output failure settled   | Inspect provider error and usage metadata           |
| `ai.call.outcome_unknown`      | error      | Provider processing cannot be proven       | Reconcile provider records; do not auto-refund      |
| `ai.call.settlement_uncertain` | error      | Database settlement could not be confirmed | Inspect the call by ID before retrying or adjusting |
| `ai.call.recovered`            | warn/error | An expired lease was settled by recovery   | Error level means expiry after provider ownership   |

Start with alerts for any `ai.call.outcome_unknown`,
`ai.call.settlement_uncertain`, post-provider recovery, or positive
`costOverrunMicros`. Tune thresholds only after measuring normal traffic.

## Admin Console

Administrators can open `/admin/ai-usage` to review UTC period summaries,
provider budget utilization, admitted calls, and correlation metadata. Filters
cover persisted status, operation, user/call identifiers, and provider request
ID. Selecting a row shows admission, provider ownership, and terminal
timestamps together with credit and cost settlement.

The console is read-only and is not a replacement for telemetry search:

- admission rejections are emitted as telemetry but do not create `AiCall`
  rows, so they do not appear in dashboard totals;
- the lifecycle display is derived from current ledger fields, not a complete
  event history or OpenTelemetry trace;
- prompts, task content, request hashes, stored responses, and raw provider
  payloads are never returned by the admin query;
- reconciliation and balance corrections still require an audited workflow
  that this version does not provide.

## Triage Sequence

1. Capture `callId`, `requestId`, event name, error code, model, provider request
   and response IDs, and timestamp from the log event.
2. Open the admin console for the first read-only view, then read the `AiCall`
   row and its budget using the queries below when SQL-level evidence is needed.
3. Determine whether the call is active, terminal, or inconsistent with the
   state machine in `ARCHITECTURE.md`.
4. For ambiguous provider outcomes, compare the provider request record and
   billing export before considering a correction.
5. Check whether PgBoss recovery is running and whether other active leases are
   accumulating.
6. Preserve logs and database results in the incident record. Do not include
   task descriptions, prompts, credentials, or raw provider payloads.

## Read-Only Database Queries

Replace parameters using your database client's parameter binding. Do not paste
untrusted IDs into SQL strings.

### Inspect One Call

```sql
SELECT
  c.id,
  c."userId",
  c.operation,
  c."requestId",
  c.status,
  c."providerAttemptId",
  c."providerRequestId",
  c."providerResponseId",
  c.model,
  c."promptTokens",
  c."cachedPromptTokens",
  c."completionTokens",
  c."reservedCostMicros",
  c."actualCostMicros",
  c."costEstimated",
  c."costOverrunMicros",
  c."creditReserved",
  c."creditCharged",
  c."errorCode",
  c."leaseExpiresAt",
  c."completedAt",
  c."createdAt",
  c."updatedAt"
FROM "AiCall" c
WHERE c.id = :call_id;
```

### Find Stale Active Calls

```sql
SELECT
  id,
  "userId",
  operation,
  status,
  "leaseExpiresAt",
  "providerRequestId",
  "providerResponseId",
  "reservedCostMicros"
FROM "AiCall"
WHERE status IN ('RESERVED', 'PROVIDER_STARTED')
  AND "leaseExpiresAt" <= CURRENT_TIMESTAMP
ORDER BY "leaseExpiresAt" ASC;
```

### Compare Recorded And Expected Reservations

```sql
SELECT
  b.id,
  b."userId",
  b."periodStart",
  b."reservedMicros",
  COALESCE(
    SUM(c."reservedCostMicros") FILTER (
      WHERE c.status IN ('RESERVED', 'PROVIDER_STARTED')
    ),
    0
  ) AS "expectedReservedMicros"
FROM "AiBudget" b
LEFT JOIN "AiCall" c ON c."budgetId" = b.id
GROUP BY b.id
HAVING b."reservedMicros" <> COALESCE(
  SUM(c."reservedCostMicros") FILTER (
    WHERE c.status IN ('RESERVED', 'PROVIDER_STARTED')
  ),
  0
);
```

Any result indicates an invariant breach or an unsupported manual edit. Stop
automated correction and investigate the transaction history and deployment
version.

### Review Recent Exceptional Outcomes

```sql
SELECT
  id,
  status,
  "errorCode",
  model,
  "providerRequestId",
  "providerResponseId",
  "promptTokens",
  "cachedPromptTokens",
  "completionTokens",
  "actualCostMicros",
  "costEstimated",
  "costOverrunMicros",
  "createdAt",
  "completedAt"
FROM "AiCall"
WHERE status IN ('FAILED', 'OUTCOME_UNKNOWN')
   OR "costOverrunMicros" > 0
ORDER BY "createdAt" DESC
LIMIT 100;
```

## Incident Procedures

### `OUTCOME_UNKNOWN`

- Do not retry automatically and do not refund based only on a timeout.
- Locate the HTTP request using `providerRequestId` and the completion using
  `providerResponseId` when present. Use the narrow timestamp/model window when
  neither identifier is available.
- Compare provider usage with `reservedCostMicros` and `actualCostMicros`.
- This version has no auditable adjustment command. Record the reconciliation
  result and implement an adjustment ledger before changing balances.

### `SETTLEMENT_UNCERTAIN`

- Query the call because a lost database acknowledgement may hide a committed
  terminal settlement.
- If `SUCCEEDED`, verify one linked `GptResponse`; the same request ID should
  replay it.
- If still `PROVIDER_STARTED`, preserve provider evidence and allow recovery to
  classify the expired lease as unknown. Do not create a second provider call.
- If the call is terminal but its response or budget is inconsistent, treat it
  as an invariant incident.

### Stale Lease Accumulation

- Confirm the PgBoss job declared in `demo-ai-app.wasp.ts` is enabled and runs
  every minute.
- Check job failures and database connectivity.
- Admission also recovers expired calls for the same user and operation; a
  growing global backlog still indicates that scheduled recovery is unhealthy.
- Recovery before provider ownership refunds reservations. Recovery after
  ownership charges the estimate and raises an error-level event.

### Admission Rejection Spike

- `RATE_LIMITED` and `CONCURRENT_LIMIT` can indicate repeated clicks, a client
  retry loop, or real demand.
- `BUDGET_EXCEEDED` is shared across the user's AI operations for the UTC day.
- `NO_CREDITS` applies only when the subscription is not credit exempt.
- `IDEMPOTENCY_CONFLICT` usually means a client reused one request ID for
  different canonical input.
- Use `retryAfterSeconds` where provided; do not bypass controls during an
  incident without a recorded policy decision.

### Provider Rate Limit

- `PROVIDER_RATE_LIMITED` is a known pre-processing rejection, so provider
  budget and product credit are refunded.
- Respect `retryAfterSeconds` from the provider instead of immediately creating
  a new logical request.
- Repeated provider throttling across users requires a distributed circuit
  breaker or project-level capacity change; this module currently only
  propagates the provider delay.

### Cost Overrun

- Compare the persisted pricing version and token counts with the provider
  response and current adapter configuration.
- Check cached input separately. Missing or inconsistent cached-token details
  intentionally produce a conservative full-input-price estimate with
  `costEstimated` set to true.
- A positive overrun is recorded, not hidden. Repeated overruns require a safer
  reservation estimate or lower output limit.

## Privacy And Retention

- Application telemetry must never contain prompt text, task descriptions, raw
  user IDs, API keys, or complete provider payloads.
- Restrict database access because `AiCall.userId` is intentionally available
  for ledger ownership even though logs use a hash.
- Define log and ledger retention in the deployment policy. This module does not
  delete or archive usage rows.
