# AI usage guard — design notes

Handover document. `README.md` is the short version: what the module does and how
to use it. This one is the long version: exactly what runs, every race it
resolves, every clock it consults, and the invariants that must keep holding.

Read this before changing `guard.ts` or either `AiUsageStore` implementation.
[`CONCURRENCY.md`](./CONCURRENCY.md) goes one layer lower still: the actual SQL
each step runs, what Postgres does with it, and the empirical evidence that it
works.

## The pipeline in pseudocode

Faithful to `guard.ts`. Each `ATOMIC` line is one database statement whose
**return value** is the decision — that is the whole basis of correctness here.
Nothing holds a lock across step 8, which is the only slow step.

```
runGuardedAiCall(userId, operation, idempotencyKey, args, policy, now):

    fingerprint   = sha256(operation + " " + stableStringify(args))[0:32]
    abandonedAt   = now - policy.attemptTimeoutInSeconds     # 120s
    creditsToTake = policy.creditsPerCall                    # 0 for subscribers

    # ---- 1. Claim the idempotency key -------------------------------------
    # The insert IS the lock. The row is also the audit record.
    ATOMIC  INSERT AiUsageLog(userId, idempotencyKey, fingerprint,
                              status='pending', startedAt=now)
            -- UNIQUE(userId, idempotencyKey)

    if insert lost the unique constraint:
        existing = load row by (userId, idempotencyKey)

        if existing.status == 'succeeded' and existing.resultJson != null:
            return REPLAY(existing.resultJson)         # the canonical retry

        # Take over a dead or finished attempt; exactly one caller may.
        ATOMIC  UPDATE AiUsageLog SET status='pending', startedAt=now,
                                      attempts = attempts + 1
                WHERE id = existing.id
                  AND (status IN ('failed','rejected')
                       OR (status = 'pending' AND startedAt < abandonedAt))
        if rows_affected != 1:
            throw 409 duplicate_in_flight
        attempt = existing
    else:
        attempt = the row just inserted

    # ---- 2. Content-based deduplication -----------------------------------
    if policy.dedupeWindowInSeconds > 0:
        duplicate = SELECT ... FROM AiUsageLog
                    WHERE userId = userId
                      AND operation = operation
                      AND requestFingerprint = fingerprint
                      AND id != attempt.id
                      AND ( (status = 'succeeded' AND resultJson IS NOT NULL
                             AND settledAt >= now - dedupeWindowInSeconds)
                            OR
                            (status = 'pending' AND startedAt >= abandonedAt
                             AND (createdAt, id) < (attempt.createdAt, attempt.id)) )
                    ORDER BY createdAt DESC LIMIT 5
                    -- then prefer a settled match over an in-flight one

        if duplicate is settled:
            settle(attempt, 'succeeded', cost=0, credits=0,
                   resultJson=duplicate.resultJson,
                   replayedFromAttemptId=duplicate.id)
            return REPLAY(duplicate.resultJson)

        if duplicate is in flight:
            settle(attempt, 'rejected', reason='duplicate_in_flight')
            throw 409 duplicate_in_flight

    # ---- 3. Concurrency gate ----------------------------------------------
    # Only attempts OLDER than mine count. See "Ordering" below.
    olderLive = SELECT count(*) FROM AiUsageLog
                WHERE userId = userId AND status = 'pending'
                  AND startedAt >= abandonedAt
                  AND (createdAt, id) < (attempt.createdAt, attempt.id)

    if olderLive >= policy.maxConcurrentAttempts:
        settle(attempt, 'rejected', reason='too_many_concurrent_attempts')
        throw 429

    # ---- 4. Request rate limits -------------------------------------------
    # Increment FIRST, judge the returned value. Reading then writing would let
    # N concurrent requests all read the same sub-limit number.
    for rule in policy.rateLimits:                 # minute, hour
        key = counterKey(userId, '*', 'attempts', rule.window, windowStart(now))
        ATOMIC  n = UPSERT AiUsageCounter[key] += 1 RETURNING value

        if n > rule.max:
            settle(attempt, 'rejected', reason='rate_limited')
            throw 429 retryAfter=secondsUntilWindowEnd(now, rule.window)
            # NOT rolled back: a refused request is still inbound load.

    # ---- 5. Daily spend ceiling -------------------------------------------
    # Read-only. A call's cost is unknown until it returns, so the last admitted
    # call of the day may overshoot by one call. Bounded and accepted.
    spent = READ AiUsageCounter[spendKey(userId, today)]
    if spent >= policy.dailySpendCapInMicroUsd:
        settle(attempt, 'rejected', reason='daily_spend_cap_reached')
        throw 429 retryAfter=secondsUntilMidnightUTC(now)

    # ---- 6. Daily quota slot ----------------------------------------------
    ATOMIC  calls = UPSERT AiUsageCounter[callsKey(userId, today)] += 1 RETURNING value
    if calls > policy.dailyCallQuota:
        ATOMIC  AiUsageCounter[callsKey] -= 1          # give the slot back
        settle(attempt, 'rejected', reason='daily_quota_exhausted')
        throw 429 retryAfter=secondsUntilMidnightUTC(now)

    # ---- 7. Reserve credits -----------------------------------------------
    if creditsToTake > 0:
        ATOMIC  UPDATE User SET credits = credits - creditsToTake
                WHERE id = userId AND credits >= creditsToTake
        if rows_affected == 0:
            ATOMIC  AiUsageCounter[callsKey] -= 1
            settle(attempt, 'rejected', reason='out_of_credits')
            throw 402

    # ---- 8. Call the provider (the only slow step; no locks held) ----------
    try:
        execution = execute()          # { result, model, promptTokens, completionTokens }
    catch error:
        ATOMIC  AiUsageCounter[callsKey] -= 1          # failure delivers no value
        if creditsToTake > 0:
            ATOMIC  UPDATE User SET credits = credits + creditsToTake
        settle(attempt, 'failed', errorCode=shortCode(error), credits=0)
        raise                          # rate limit counters are NOT refunded
    # ---- 9. Settle ---------------------------------------------------------
    cost = ceil(promptTokens * inRate + completionTokens * outRate)   # micro-USD, min 1
    ATOMIC  AiUsageCounter[spendKey] += cost
    settle(attempt, 'succeeded', model, tokens, cost,
           credits=creditsToTake, resultJson=JSON(execution.result))

    return EXECUTED(execution.result)
```

## Concurrency control

Every place two requests can collide, and what resolves it. There is no
`SELECT ... FOR UPDATE` and no serialisable transaction anywhere: each row is a
conditional write whose affected-row count or returned value is the verdict.
For the statements themselves, session-by-session timelines, and which lock each
one actually takes, see [`CONCURRENCY.md`](./CONCURRENCY.md).

| #   | Race                                      | Primitive                                                 | Who wins                                            |
| --- | ----------------------------------------- | --------------------------------------------------------- | --------------------------------------------------- |
| 1   | Same idempotency key, concurrent          | `INSERT` against `UNIQUE(userId, idempotencyKey)`         | Inserter wins; loser gets `P2002` → `409`           |
| 2   | Two retries reopening one failed attempt  | `UPDATE ... WHERE status IN (...)`, check `rows_affected` | The one that sees `1`                               |
| 3   | Concurrent identical args, different keys | `pending` fingerprint match ordered by `(createdAt, id)`  | Oldest proceeds, rest `409`                         |
| 4   | N concurrent calls from one user          | `COUNT(*)` of older live attempts                         | Oldest `maxConcurrentAttempts` proceed, rest `429`  |
| 5   | Burst against a rate limit                | `UPSERT ... value += 1 RETURNING value`                   | Whoever's returned value is `<= max`                |
| 6   | Two calls spending the last credit        | `UPDATE ... WHERE credits >= n`, check `rows_affected`    | The one that sees `1`; balance never goes negative  |
| 7   | Two first-writes to one counter row       | `upsert` → catch `P2002` → plain increment                | Both, after a retry (Prisma's upsert is not atomic) |
| 8   | Quota slot over-issue                     | Increment-then-check; release when not executing          | Admitted count never exceeds the quota              |

### Ordering: why "strictly older" appears twice

Rows 3 and 4 both compare `(createdAt, id)` against the caller's own attempt
rather than counting everything pending.

Symmetric comparison is a trap. If two simultaneous requests can each see the
other, they reach the same verdict and **both** pass or **both** fail. Imposing a
total order breaks the tie: the oldest sees nothing ahead of it and proceeds,
everyone else sees at least one and backs off.

The `id` tie-break is load-bearing, not decorative — two requests landing in the
same millisecond is ordinary, and `createdAt` alone leaves them incomparable.

This bit us for real: the first version of the in-flight duplicate check compared
symmetrically and refused both requests. `guard.test.ts` caught it.

## Time windows

Ten different clocks. The column that matters most is **measured from** — it is
where the subtle bugs live.

| Window                | Length | Measured from                   | Kind              | Purpose                                 |
| --------------------- | ------ | ------------------------------- | ----------------- | --------------------------------------- |
| Rate limit (minute)   | 60 s   | UTC-aligned boundary            | Fixed / tumbling  | Cap inbound request rate                |
| Rate limit (hour)     | 1 h    | UTC-aligned boundary            | Fixed / tumbling  | Same, longer horizon                    |
| Daily call quota      | 24 h   | UTC midnight                    | Fixed / tumbling  | Meter delivered value                   |
| Daily spend cap       | 24 h   | UTC midnight                    | Fixed / tumbling  | Ceiling on provider cost                |
| Dedupe window         | 15 s   | **prior attempt's `settledAt`** | Sliding vs. `now` | Absorb double submits                   |
| Attempt timeout       | 120 s  | attempt's `startedAt`           | Sliding vs. `now` | Stop an abandoned attempt from blocking |
| Abandoned sweep grace | 15 min | attempt's `startedAt`           | Cleanup job       | Mark abandoned attempts `failed`        |
| Result cache          | 1 h    | attempt's `createdAt`           | Cleanup job       | Keep replay possible                    |
| Log retention         | 90 d   | attempt's `createdAt`           | Cleanup job       | Audit trail                             |
| Counter sweep grace   | 1 h    | counter's `expiresAt`           | Cleanup job       | Delete dead counter rows                |

### Two different "abandoned" thresholds — not a duplicate

`attemptTimeoutInSeconds` (120 s, `policy.ts`) and `ABANDONED_ATTEMPT_GRACE_IN_MS`
(15 min, `cleanup.ts`) both describe a dead attempt, and they are deliberately
different numbers doing different jobs:

- **120 s** is what the _guard_ honours at request time. After it, the attempt
  stops occupying a concurrency slot and its idempotency key can be reclaimed.
  Short, because a live user is waiting on it.
- **15 min** is when the _cleanup job_ rewrites the row to `failed`. Purely
  cosmetic and forensic — it stops the admin dashboard showing rows that read as
  perpetually in progress. Long, so it can never race a request that the guard
  still considers live.

The ordering matters: the sweep threshold must stay comfortably larger than the
guard's timeout. If they ever cross, the job could mark an attempt dead while a
request is still working on it.

### Fixed windows, and what that costs

Rate limits, quota and spend all use fixed (tumbling) windows aligned to UTC. A
fixed window admits up to **2x** the nominal rate across a boundary — ten
requests at 11:59:59 and ten more at 12:00:01 all pass a "10 per minute" limit.

Accepted deliberately: a fixed window is one atomic increment, while a sliding
window needs a per-user sorted set or a timestamp scan. If you ever need the
stricter behaviour, replace it inside `AiUsageStore`; `guard.ts` does not care.

The window start is encoded into the counter key, so a new window automatically
starts from a fresh row and expiry is a plain `DELETE WHERE expiresAt < now()`.

### The dedupe window is measured from settlement — do not "simplify" this

Every other window is measured from when something _started_. The dedupe window
is the exception: it matches on the previous attempt's `settledAt`.

Measuring it from `createdAt` looks equivalent and is not. It shortens the window
by however long the provider took, so any call **slower than the window** has
already aged out of it by the time it finishes. Deduplication then only ever
fires for fast calls — while the slow ones, which are the expensive ones and the
ones users are most likely to resubmit, are never caught.

This shipped as a bug and was found by running a real request through a proxy: a
23-second call followed by an identical one two seconds later was billed twice.
`guard.test.ts` has a regression test named for this case.

## Invariants

These must hold after any change. Each has a test; if you break one, a test
should fail before a user does.

1. **A user's credit balance never goes negative.** Guaranteed by the conditional
   decrement in step 7, not by any check preceding it.
2. **A failed provider call costs the user nothing.** Credits refunded, daily
   quota slot released, `creditsCharged = 0` on the row.
3. **Rate limit counters are never refunded.** A refused request is still load.
   This is what stops a hammering client from earning free retries.
4. **The number of admitted calls per day never exceeds `dailyCallQuota`.** Every
   admitted call holds its `+1`; only non-executing paths release theirs.
5. **One logical call produces at most one provider charge.** Covered jointly by
   the idempotency key and the fingerprint, for both settled and in-flight cases.
6. **Every attempt leaves exactly one audit row**, including refusals — except a
   duplicate idempotency key, which reuses the row it collided with and bumps
   `attempts`.
7. **An abandoned attempt stops blocking within `attemptTimeoutInSeconds`.** One
   lost server process must not lock a user out until support intervenes.

## Known gaps

Stated plainly so nobody rediscovers them the hard way.

- **Identical requests outside the dedupe window are billed again.** By design —
  that is "regenerate". The knob is `policy.dedupeWindowInSeconds`; set it to `0`
  for a feature where re-rolling is the point.
- **The last admitted call of a day can overshoot the spend cap** by one call's
  cost, because cost is only known after the call returns.
- **A failed refund is not retried.** The audit row shows `failed` with
  `creditsCharged = 0`, so it is reconcilable, but nothing compensates
  automatically. A retrying compensation job is the obvious next step.
- **Counters live in Postgres**, adding a few writes per call. The
  `AiUsageStore` seam exists so they can move to Redis without touching
  `guard.ts`.
- **Limits are compile-time constants** in `policy.ts`, not per-plan database
  rows.

## Where to look

| Question                                  | File                              |
| ----------------------------------------- | --------------------------------- |
| What runs, in what order                  | `guard.ts`                        |
| What the limits are                       | `policy.ts`                       |
| How windows and counter keys are computed | `policy.ts`                       |
| What a call costs                         | `pricing.ts`                      |
| How duplicates are detected               | `fingerprint.ts`                  |
| What the database actually does           | `prismaStore.ts`                  |
| The SQL, the locks, the proof it works    | `CONCURRENCY.md`                  |
| How to fake all of it in a test           | `testing/inMemoryAiUsageStore.ts` |
| Which HTTP status a refusal maps to       | `errors.ts`                       |
