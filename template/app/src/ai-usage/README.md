# AI usage guard

Quota, rate limiting, duplicate suppression and cost auditing for AI operations.

## Why

`generateGptResponse` used to check the credit balance, call OpenAI, and then
decrement credits in a separate transaction. The original code said so itself:

> On the flipside, users can theoretically abuse this and spend more credits than
> they have, but the damage should be pretty limited.

Two requests could both read `credits === 1`, both get a paid completion, and
both decrement — leaving the balance at `-1` and us with two bills. There was
also no rate limit, no per-day ceiling, no protection against a double-clicked
button, and no record of what any of it cost.

For the full pipeline in pseudocode, every race it resolves, every time window it
consults, and the invariants that must keep holding, see
[`DESIGN.md`](./DESIGN.md). For the SQL underneath — the exact statements, the
locks Postgres takes, and the measurements that confirm the behaviour — see
[`CONCURRENCY.md`](./CONCURRENCY.md).

## Adding the guard to an operation

```ts
const outcome = await runAiOperation({
  user: context.user,
  operation: AiOperationName.GenerateGptResponse,
  args: { hours, tasks }, // hashed, to detect duplicate submissions
  idempotencyKey: idempotencyKey ?? randomUUID(),
  decodeResult: (json) => mySchema.parse(JSON.parse(json)),
  execute: () => callTheProvider(),
});

outcome.result; // typed result, whether it was computed or replayed
outcome.kind; // "executed" | "replayed"
```

`execute` should do the provider call and nothing else, and return token usage so
the call can be priced. Throwing from it is safe: the guard refunds the reserved
credit and records the failure.

## The pipeline

Each step is one atomic statement whose _return value_ is the decision. Nothing
holds a lock while the provider call is in flight, so this stays correct across
multiple server processes.

| #   | Step                                           | Refusal                                |
| --- | ---------------------------------------------- | -------------------------------------- |
| 1   | Claim the idempotency key (also the audit row) | `409 duplicate_in_flight`              |
| 2   | Replay an identical recent request             | `409 duplicate_in_flight` if in flight |
| 3   | Refuse if calls are already in flight          | `429 too_many_concurrent_attempts`     |
| 4   | Refuse if over the request rate                | `429 rate_limited`                     |
| 5   | Refuse if over today's spend ceiling           | `429 daily_spend_cap_reached`          |
| 6   | Take a daily quota slot                        | `429 daily_quota_exhausted`            |
| 7   | Reserve credits                                | `402 out_of_credits`                   |
| 8   | Call the provider                              | provider error, credits refunded       |
| 9   | Record tokens, cost and result                 | —                                      |

The order matters: a duplicate submission never burns rate limit budget, and a
rate-limited request never touches the credit balance.

## The three duplicate defences

They cover different failure modes, which is why all three exist:

1. **Idempotency key** — the client says "this is a retry". Unique on
   `(userId, idempotencyKey)`, so a concurrent duplicate loses the insert.
2. **Content fingerprint** — a stable hash of the arguments catches duplicates
   the client failed to label: a double click that minted two keys, the same form
   open in two tabs, a retry after a dropped socket.
3. **Concurrency gate** — caps how many calls one user may have running at once.
   This one is about resource use rather than double billing; it only limits
   duplicates as a side effect.

Layers 1 and 2 both cover the in-flight case as well as the settled one. A
fingerprint match against a _pending_ attempt is refused with
`409 duplicate_in_flight` rather than replayed, because there is no result to
hand back yet. Without that, two concurrent identical requests carrying
different idempotency keys are invisible to each other and both get billed —
free-tier users were shielded only by the concurrency gate happening to be 1,
while subscribers were exposed.

Layers 2 and 3 both count only attempts _strictly older_ than the caller's,
ordered by `(createdAt, id)`. Symmetric comparison is a trap here: if two
simultaneous requests can each see the other, they either both pass or both
fail. Strict ordering makes the oldest win and the rest back off.

## Rate limit vs. quota

Deliberately different rules, because they exist for different reasons:

- **Rate limits** cap inbound pressure. Every attempt that reaches the limiter
  counts, including ones later refused for another reason. Hammering a refused
  endpoint therefore keeps you rate limited rather than granting free retries.
- **Quota and spend** meter value delivered. Only calls we actually send to the
  provider consume them, and the slot is returned if the provider fails.

## Money

Costs are integer micro-USD (1 USD = 1,000,000). Per-call costs are fractions of
a cent, so floats drift once you sum a day of them; integers keep the daily
counter exact and let it live in a column that can be incremented atomically.
A non-empty call always costs at least 1 micro-USD, so unbounded tiny calls
cannot stay invisible to the spend cap.

Unknown models are priced at the most expensive known rate. Over-reporting on an
unpriced model is recoverable; letting a silent model upgrade run free is not.

## Layout

| File             | Role                                                   |
| ---------------- | ------------------------------------------------------ |
| `guard.ts`       | The pipeline. Pure, no Wasp imports, unit tested.      |
| `policy.ts`      | Limits per tier, window arithmetic, counter keys.      |
| `pricing.ts`     | Model price table and cost arithmetic.                 |
| `fingerprint.ts` | Stable hashing of request arguments.                   |
| `errors.ts`      | Rejection reasons and their HTTP mapping.              |
| `store.ts`       | The persistence contract the guard needs.              |
| `prismaStore.ts` | Postgres implementation of that contract.              |
| `aiOperation.ts` | Wasp-facing entry point; maps refusals to `HttpError`. |
| `operations.ts`  | Queries: the user's own budget, admin reporting.       |
| `cleanup.ts`     | Scheduled job: expiry, abandoned attempts, retention.  |

The split exists so the interesting logic is testable. `guard.ts` talks to an
`AiUsageStore` interface rather than to Prisma, so the tests can interleave
operations deterministically — which is not something you can do reliably against
a real database in a unit test.

## Tests

```sh
cd template/app && npm test
```

`guard.test.ts` covers the concurrency behaviour, including the last-credit race
above. That test is load-bearing: reverting step 7 to the old read-then-write
pattern makes it fail with two successful calls instead of one.

The unit tests only cover files that avoid `wasp/*` imports, so they cannot
catch type errors against the generated SDK. Run `wasp start` for those.

> **Adding a query here?** Declare its return type as a `type` alias, not an
> `interface`. Wasp requires the return type to be assignable to `Payload`,
> which needs an implicit index signature — TypeScript grants that to object
> type aliases but not to interfaces, because an interface can be reopened by
> declaration merging. An `interface` fails the SDK build with "Index signature
> for type 'string' is missing".

## Data retention

`purgeAiUsageDataJob` runs every 15 minutes and: deletes expired counters, marks
attempts abandoned by a dead process as failed, clears cached result payloads
after an hour, and deletes log rows after 90 days. Dropping the payload early
bounds how much user content the table holds without losing accounting data.
