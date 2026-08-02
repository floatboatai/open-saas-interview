# Architecture Decisions

This file records decisions that are easy to undo accidentally when a future
change is made with incomplete context. Add a new numbered decision instead of
silently rewriting the rationale for an old one.

## ADR-001: PostgreSQL Is The Usage Source Of Truth

**Status:** Accepted

**Context:** Credit, daily budget, idempotency, call state, and stored response
must move together. PostgreSQL and Prisma already back the application.

**Decision:** Keep admission and settlement in Serializable PostgreSQL
transactions. Use unique constraints, conditional updates, leases, and bounded
transaction retries for contention.

**Consequences:** There is one auditable ledger and no Redis/PostgreSQL
dual-write window. PostgreSQL receives rate-limit traffic, which is acceptable
at the current volume.

**Reconsider when:** Measured contention or request volume exceeds the database
budget. A Redis design must then specify its authority, atomicity boundary,
reconciliation process, and behavior when either store is unavailable.

## ADR-002: Provider Execution Remains Synchronous

**Status:** Accepted

**Context:** The current page waits for the generated schedule. Moving only the
provider call to MQ would still require result polling, cancellation, durable
job identity, and user-visible asynchronous states.

**Decision:** Keep the provider call in the request path. Use Wasp's PostgreSQL-
backed PgBoss only for stale-lease recovery.

**Consequences:** The product flow remains simple and provider latency occupies
one request. Recovery does not require another infrastructure system.

**Reconsider when:** The product accepts asynchronous generation, provider
latency exceeds request limits, or independent worker scaling is required. The
queued design must preserve the same idempotency key and provider ownership
semantics.

## ADR-003: Claim Provider Ownership In A Separate State

**Status:** Accepted

**Context:** A worker can crash after admission, and a database acknowledgement
can be lost after the ownership update commits. Calling the provider directly
after admission cannot distinguish these cases safely.

**Decision:** Use `RESERVED` before external execution and
`PROVIDER_STARTED` after one stable attempt ID claims ownership. Retrying the
same claim is idempotent; another attempt is rejected.

**Consequences:** Pre-provider expiry can be refunded safely. Post-provider
expiry becomes unknown and is charged conservatively. The extra transition is
required even though generation is synchronous.

**Reconsider when:** The provider accepts a durable idempotency key and exposes
authoritative request reconciliation. Even then, keep explicit ownership unless
the replacement proves equivalent crash behavior.

## ADR-004: Unknown Outcomes Are Charged Conservatively

**Status:** Accepted

**Context:** A timeout or broken connection does not prove that the provider did
no work. Automatic refunds can allow repeated paid calls and understate spend.

**Decision:** Settle ambiguous failures as `OUTCOME_UNKNOWN`, charge the
reserved provider estimate, and charge a reserved product credit. Do not permit
an automatic retry with the same request ID.

**Consequences:** The ledger favors bounded platform spend over optimistic user
refunds. Operators need provider reconciliation before correcting a charge.

**Reconsider when:** A provider reconciliation API can prove whether the call
was processed. Add auditable adjustment records before automating corrections.

## ADR-005: Pin Model Pricing And Store Integer Micro-Dollars

**Status:** Accepted

**Context:** Provider aliases and prices can change independently of deployed
code. Floating-point currency introduces rounding ambiguity, and token usage may
be unavailable on some failures.

**Decision:** Pin the model identifier and an explicit pricing version in the
provider adapter. Persist uncached-input, cached-input, and output prices on
each call. Reserve the maximum quoted output cost and store monetary values as
integer micro-US dollars using conservative ceiling arithmetic. Treat cost as
exact only when the provider supplies the complete cached-token breakdown.

**Consequences:** Historical charges remain explainable after price changes.
Unexpected actual cost is recorded as an overrun instead of being hidden.

**Reconsider when:** Multiple providers, currencies, or models are supported.
Move pricing to a versioned catalog while retaining immutable call snapshots.

## ADR-006: Use DDD-Lite Boundaries

**Status:** Accepted

**Context:** The business rules are subtle enough to isolate, but the bounded
context is small and the host repository follows pragmatic Wasp/Prisma patterns.

**Decision:** Keep pure policy in `domain`, orchestration and ports in
`application`, and SDK/database/logging adapters in `infrastructure`. Do not add
repositories, aggregates, mappers, or value-object classes unless they remove a
demonstrated coupling or invariant risk.

**Consequences:** Domain behavior can be tested without frameworks while the
implementation remains recognizable to repository maintainers.

**Reconsider when:** More AI operations share policies, settlement becomes a
larger aggregate, or persistence concerns start leaking into application code.

## ADR-007: Keep The Admin Console Read-Only

**Status:** Accepted

**Context:** Reviewers and operators need to inspect budget use, terminal
outcomes, and provider correlation without granting the dashboard authority to
mutate the accounting ledger.

**Decision:** Expose an admin-authorized projection of `AiCall` and `AiBudget`.
Exclude prompts, responses, request hashes, and provider payloads. Derive the
visible lifecycle from persisted timestamps and do not label it as a trace.

**Consequences:** The page makes the control flow inspectable without adding a
second event store or manual refund path. Admission rejections remain visible
only in structured telemetry because no call row exists for them.

**Reconsider when:** Operators need provider reconciliation or balance
adjustments. Add immutable adjustment and event records before adding any
write action to the page.
