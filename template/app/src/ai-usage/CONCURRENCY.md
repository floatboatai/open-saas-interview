# Concurrency control, at the SQL level

[`DESIGN.md`](./DESIGN.md) describes the pipeline in application pseudocode. This
document is the layer underneath: the actual statements each step runs, what the
database does with them, and why that is enough without a lock.

Read this before changing anything in `prismaStore.ts`. Every method in that file
looks like it could be simplified, and most of the obvious simplifications are
wrong in a way that only shows up under load.

## The constraint that shapes everything

The usual way to make "check, then act, then record" safe is to wrap it in a
transaction. That is unavailable here, because the middle step is a network call
to an AI provider. Measured against a real endpoint: **13.8 s** for a successful
completion, **~33 s** when the provider errors and the OpenAI SDK works through
its retry backoff.

Holding a transaction open for 13 seconds means connection-pool exhaustion, row
locks blocking every other request from the same user, and a connection count
that grows linearly with concurrency. `SERIALIZABLE` has the same problem and
adds expensive conflict retries on top.

So the rule the whole module is built around:

> **No lock is held across the provider call.**

What replaces it: each decision is compressed into **one statement**, and that
statement's **affected-row count or returned value is the verdict**. The
statement is instantaneous, the verdict is atomic, and the lock is gone before
the next one starts.

## 0. The counter-example

This is what `generateGptResponse` did before, and why the original code's own
comment admitted users could overspend:

```sql
-- Session A                                Session B
BEGIN;
SELECT credits FROM "User" WHERE id='u1';
-- => 1
                                           BEGIN;
                                           SELECT credits FROM "User" WHERE id='u1';
                                           -- => 1     <- a plain SELECT takes no
                                           --             exclusive lock
-- application: 1 >= 1  ok                 -- application: 1 >= 1  ok
[HTTP -> OpenAI, 13 s]                     [HTTP -> OpenAI, 13 s]
UPDATE "User" SET credits = credits - 1
  WHERE id='u1';
COMMIT;                  -- credits = 0
                                           UPDATE "User" SET credits = credits - 1
                                             WHERE id='u1';
                                           COMMIT;    -- credits = -1   WRONG
```

Two paid completions, one credit. Both escapes are closed off:
`SELECT ... FOR UPDATE` would take the right lock but has to hold it until
`COMMIT`, i.e. across those 13 seconds; `SERIALIZABLE` needs the transaction
alive for just as long.

## 1. Conditional UPDATE — row lock plus WHERE re-evaluation

`prismaStore.ts` → `reserveCredits`

```sql
UPDATE "User"
   SET credits = credits - 1
 WHERE id = 'u1'
   AND credits >= 1;          -- the test lives inside the statement
-- returns "UPDATE 1" or "UPDATE 0"; that number is the verdict
```

```
t0  A: UPDATE ... WHERE credits >= 1
       |- locate the tuple for id='u1', take a ROW EXCLUSIVE lock
       |- evaluate credits(1) >= 1  -> true
       |- write the new version, credits = 0
       '- autocommit -> commit, release the lock
       => UPDATE 1        A wins

t1  B: UPDATE ... WHERE credits >= 1
       |- lock is free, acquire it
       |- evaluate credits(0) >= 1  -> false
       '- no rows match
       => UPDATE 0        B learns it lost -> 402 out_of_credits
```

If B arrives _while_ A is still running, the interesting part happens:

```
t0.0  A: holds the row lock, not yet committed
t0.1  B: tries to lock the same row -> blocks
t0.2  A: COMMIT, releases
t0.3  B: wakes up
         |- the tuple version in B's snapshot has been updated
         |- EvalPlanQual: fetch the latest version and RE-RUN THE WHERE CLAUSE
         '- credits(0) >= 1 -> false
      => UPDATE 0
```

That `EvalPlanQual` step is precisely why a conditional UPDATE is safe under
READ COMMITTED while the counter-example above is not. When an UPDATE meets a
concurrently-modified row it does not fall back on its own snapshot; it re-reads
the current version and re-checks the predicate. A plain `SELECT` has no such
mechanism and forever sees its snapshot.

Two implementation notes:

- Prisma's `updateMany`, not `update`, because only the former accepts a
  non-unique filter _and_ reports the affected-row count. `update` throws on no
  match, which turns the verdict into exception handling.
- `reopenAttempt` uses the same shape to revive an abandoned attempt: several
  concurrent retries race, and exactly one sees `count === 1`.

## 2. INSERT plus a unique index — index conflict as a mutex

`prismaStore.ts` → `claimAttempt`

```sql
CREATE UNIQUE INDEX ON "AiUsageLog" ("userId", "idempotencyKey");

INSERT INTO "AiUsageLog" ("userId","idempotencyKey",status,"startedAt",...)
VALUES ('u1','key-abc','pending',now(),...);
-- success       -> this attempt is mine
-- ERROR 23505   -> someone got here first; go read their row and see its status
```

```
t0  A: INSERT ('u1','key-abc')
       |- write the heap tuple
       |- write the index entry (speculative insertion)
       '- transaction not yet committed

t1  B: INSERT ('u1','key-abc')
       |- finds a conflicting index entry
       |- but the inserter has not committed, so the outcome is unknown
       '- XactLockTableWait(A) -> B blocks          <- this is the "lock"

t2  A: COMMIT
t3  B: wakes, the conflicting entry is now visible
       => ERROR 23505 unique_violation
       => SELECT * FROM "AiUsageLog"
            WHERE "userId"='u1' AND "idempotencyKey"='key-abc';
          then branch on status: pending -> 409, succeeded -> replay the result
```

The unique index is a mutex the database maintains for us, and it handles the
hard case for free: **if A rolls back, B wakes up and its insert succeeds.** No
application code is needed to hand ownership over from a failed claimant.

The `P2002` check is duck-typed on `error.code` rather than
`instanceof Prisma.PrismaClientKnownRequestError`, because `instanceof` compares
class identity and silently stops matching the moment two copies of
`@prisma/client` end up in the module graph.

## 3. Upsert plus increment — increment first, judge second

`prismaStore.ts` → `incrementCounter`

The statement we want is one atomic upsert:

```sql
INSERT INTO "AiUsageCounter" (key, value, "expiresAt")
VALUES ('u1|generateGptResponse|attempts|minute|29876543', 1, ...)
ON CONFLICT (key) DO UPDATE
  SET value = "AiUsageCounter".value + 1
RETURNING value;              -- the post-increment value is what admission uses
```

**The increment has to come before the test.** `SELECT value`, then decide, then
write, lets N concurrent requests all read the same under-limit value and all
proceed — the same shape as the credit bug, one table over.

But there is a trap: **Prisma's `upsert` does not compile to the statement
above.** It compiles to roughly

```sql
SELECT * FROM "AiUsageCounter" WHERE key = ?;    -- does it exist?
-- exists     -> UPDATE ... SET value = value + 1 RETURNING value
-- not exists -> INSERT ...
```

which leaves a race on the **first** write of each window:

```
t0  A: SELECT key='...29876543'  -> 0 rows
t1  B: SELECT key='...29876543'  -> 0 rows      <- both decide to INSERT
t2  A: INSERT (key, 1)           -> ok, value = 1
t3  B: INSERT (key, 1)           -> ERROR 23505
t4  B: catch -> UPDATE ... SET value = value + 1 RETURNING value -> 2   correct
```

So the catch branch in `incrementCounter` is not defensive programming; it is a
**routinely-taken path**, once per counter per window. By the time it runs the
row certainly exists, and the plain `UPDATE ... value + 1` is primitive 1 again,
so it is safe. Every subsequent increment in that window takes the `UPDATE` path
and was atomic all along.

## 4. COUNT plus a total order — the one read-shaped verdict

`prismaStore.ts` → `countOlderLiveAttempts`

The first three primitives get a winner for free, because a **write** conflict
picks one. The concurrency gate is a **read** — how many attempts are pending.
Reads do not conflict, so N simultaneous requests see the same number and
**either all pass or all fail.**

The fix is to give every request a definite position and compare only against
what sits ahead of it:

```sql
-- step 1 already inserted this request's own row; createdAt comes from now()
INSERT INTO "AiUsageLog" (id,"userId","createdAt",status,"startedAt")
VALUES ('att-002','u1', now(), 'pending', now())
RETURNING id, "createdAt";
--   => att-002, 12:00:00.000

-- step 3: the concurrency gate
SELECT count(*) FROM "AiUsageLog"
 WHERE "userId"    = 'u1'
   AND status      = 'pending'
   AND "startedAt" >= now() - interval '120 seconds'        -- the lease, see below
   AND ("createdAt", id) < (TIMESTAMP '12:00:00.000', 'att-002');
--       ^^^^^^^^^^^^^^^^ row-value comparison = lexicographic total order
```

Prisma has no row-value comparison syntax, so the adapter expands it to the
equivalent `OR`:

```sql
AND (   "createdAt" <  '12:00:00.000'
     OR ("createdAt" = '12:00:00.000' AND id < 'att-002') )
```

Three requests in the same millisecond, `maxConcurrentAttempts = 1`:

```
t0  A: INSERT -> att-001 @ 12:00:00.000
t0  B: INSERT -> att-002 @ 12:00:00.000
t0  C: INSERT -> att-003 @ 12:00:00.000

t1  A: count(*) WHERE (createdAt,id) < ('12:00:00.000','att-001')  => 0   0 < 1  pass
t1  B: count(*) WHERE (createdAt,id) < ('12:00:00.000','att-002')  => 1   1 >= 1 refuse
t1  C: count(*) WHERE (createdAt,id) < ('12:00:00.000','att-003')  => 2   2 >= 1 refuse
```

**Drop the id tie-break and it breaks:**

```sql
AND "createdAt" < '12:00:00.000'
--  A => 0    B => 0    C => 0        all three pass   WRONG
```

`createdAt` is millisecond precision and two requests inside one millisecond are
routine, not exotic. Without the id, neither is "ahead of" the other and the
symmetry is never broken.

### Why "insert, then count" makes A visible to B

The ordering of steps 1 and 3 is load-bearing. Each request inserts its own row
_before_ counting, so for any two requests where A precedes B in the total order,
A's row already exists when B counts. B sees A; A does not see B, and should not.
There is no window in which two requests are invisible to each other.

### The same trick, twice

This ordering appears in two places: the concurrency gate, and the in-flight
branch of `findDuplicateAttempt`. The second one was added later and the first
version of it **omitted the ordering** — so two concurrent identical requests
each saw the other as an obstacle and **both were refused, zero succeeded.** The
unit test in `guard.test.ts` ("refuses a concurrent identical request that
carries a different key", asserting exactly one fulfilled) caught it immediately.

## 5. A full trace

Free tier, `credits = 1`, `maxConcurrentAttempts = 1`. A and B carry different
arguments, so their fingerprints differ and the gate is what separates them:

```
        Session A                                Session B
-----------------------------------------------------------------------------
(1) INSERT AiUsageLog RETURNING id,createdAt
      => att-001 @ .000  ok
                                  (1) INSERT AiUsageLog
                                        => att-002 @ .000  ok

(2) SELECT ... fingerprint dedupe => none
                                  (2) SELECT ... fingerprint dedupe => none

(3) SELECT count(*) (createdAt,id) < (.000,'att-001')
      => 0   pass
                                  (3) SELECT count(*) ... < (.000,'att-002')
                                        => 1   >= 1  refuse
                                      UPDATE AiUsageLog SET status='rejected',
                                        "rejectionReason"='too_many_concurrent_attempts'
                                      => HTTP 429
                                      B stops here, never touching the balance

(4) UPSERT counter 'rate|minute' +1 RETURNING value => 1 <= 5   ok
(5) SELECT counter 'spend|day' => 0 < 250000                    ok
(6) UPSERT counter 'calls|day'  +1 RETURNING value => 1 <= 10   ok
(7) UPDATE "User" SET credits=credits-1
      WHERE id='u1' AND credits>=1              => UPDATE 1     ok
------------  (8) HTTP -> OpenAI, 13 s. No lock is held. ------------
(9) UPDATE AiUsageLog SET status='succeeded', "settledAt"=now(),
      "costInMicroUsd"=887, "resultJson"=...
    UPSERT counter 'spend|day' +887
```

Every statement before (8) is a single autocommitted statement; together they
cost a few milliseconds. During those 13 seconds the database holds no lock for
this user at all. That is the property the whole design exists to preserve.

If (8) throws, the compensating writes run: `UPDATE "User" SET credits =
credits + 1` (primitive 1, unconditional) and the `calls|day` counter is
decremented. **The rate-limit counter is not refunded** — every inbound attempt
counts, or hammering a refused endpoint would earn free retries.

## 6. The lease — what happens when a process dies

All concurrency state lives in `status='pending'` rows. There is **no in-process
state anywhere**, which is the only reason the guard stays correct across
multiple server processes: an in-memory counter would double the effective limit
on two instances and quadruple it on four.

The cost of that choice is that a crashed process leaves a `pending` row holding
a slot forever. The lease is the `startedAt` bound already visible in §4:

```sql
-- an expired pending row stops counting toward concurrency
AND "startedAt" >= now() - interval '120 seconds'

-- and its idempotency key becomes claimable again
UPDATE "AiUsageLog"
   SET status='pending', "startedAt"=now(), attempts=attempts+1
 WHERE id = 'att-001'
   AND ( status IN ('failed','rejected')
      OR (status='pending' AND "startedAt" < now() - interval '120 seconds') );
-- the affected-row count is the verdict: of several concurrent retries,
-- exactly one sees UPDATE 1
```

A separate scheduled sweep marks such rows `failed` after **15 minutes**, purely
so the admin views do not show attempts that are eternally "in progress". The two
thresholds must stay far apart (15 min >> 120 s); if they ever cross, the sweep
can declare a request dead while it is still being served. See
[`DESIGN.md`](./DESIGN.md#two-different-abandoned-thresholds--not-a-duplicate).

## 7. What each step actually locks

| Step                    | Statement              | What the database does                                      | Verdict comes from     |
| ----------------------- | ---------------------- | ----------------------------------------------------------- | ---------------------- |
| 1 Claim idempotency key | `INSERT`               | unique-index conflict → `XactLockTableWait` on the inserter | success vs. `23505`    |
| 2 Dedupe                | `SELECT`               | MVCC snapshot read, **no lock**                             | total order + ranking  |
| 3 Concurrency gate      | `SELECT count(*)`      | MVCC snapshot read, **no lock**                             | total-order comparison |
| 4, 6 Rate limit / quota | `UPSERT ... RETURNING` | row lock (or index conflict on first write)                 | post-increment value   |
| 5 Spend ceiling         | `SELECT`               | snapshot read, **no lock**                                  | after-the-fact total   |
| 7 Reserve credits       | `UPDATE ... WHERE`     | row lock + `EvalPlanQual` re-check                          | affected-row count     |
| 8 Provider call         | —                      | **nothing at all**                                          | —                      |
| 9 Settle                | `UPDATE` + `UPSERT`    | row lock                                                    | —                      |

## 8. Verified behaviour

Against a live stack — Postgres 18 in Docker, a real API key, `gpt-4o-mini`:

| Behaviour                          | Observed                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Priced call recorded               | `succeeded, gpt-4o-mini, 4885 in, 257 out, 887 µUSD, 1 credit, 13829 ms`                                      |
| Cost arithmetic                    | `4885 × 0.15 + 257 × 0.60 = 886.95 → 887` µUSD; balance 3 → 2                                                 |
| Idempotent replay                  | same key again: 0.54 s vs. 13.8 s, byte-identical body, no second charge                                      |
| Fingerprint dedupe                 | new key, same arguments: `credits 0, cost 0, replayed = t`                                                    |
| Concurrency gate                   | 6 concurrent requests, `maxConcurrentAttempts = 1` → exactly one 200, five `429 too_many_concurrent_attempts` |
| Same-key concurrency               | `200` + `409 duplicate_in_flight`                                                                             |
| Different-key, identical arguments | `200` + `409` after the in-flight fix; **before** it, two paid calls at 952 and 956 µUSD                      |
| Failures consume no quota          | after nine failed attempts: `attempts\|hour = 9`, `calls\|day = 0`                                            |
| Authorization                      | admin overview aggregates correctly; non-admin `403`, unauthenticated `401`                                   |

Unit tests: 63 total, 27 of them in `guard.test.ts`. The last-credit race test is
load-bearing — reverting step 7 to read-then-write makes it fail with two
successful calls and a negative balance, which is how we know the test has teeth
rather than merely passing.

Rate limiting never tripped during manual testing, and that is the correct
outcome rather than a gap: each failing call spent ~33 s inside the SDK's retry
backoff, so at most two ever landed in the same 60-second window. The unit tests
cover the limiter with a controlled clock.

## 9. Honest limits

**The gate in §4 has a microsecond-wide overshoot window.** `createdAt` is
`now()`, which in Postgres is _transaction start_ time. In principle:

```
t0    A: BEGIN INSERT, createdAt = t0
t0.1  B: BEGIN INSERT, createdAt = t0.1
t0.2  B: COMMIT
t0.3  B: COUNT -> if A's insert is still uncommitted, B cannot see A, so B passes
t0.4  A: COMMIT
```

Triggering it requires A's single-row insert to commit more slowly than B's
insert _plus_ a round trip _plus_ a count. In practice it does not happen, but it
is not excluded by construction.

The consequence is bounded, because **only the gate is snapshot-based**: steps
4, 6 and 7 are all write-shaped verdicts and are unaffected. The worst outcome is
occasionally exceeding the concurrency cap by one, while the balance, the daily
quota and the daily spend total all stay exact.

Making it airtight is possible — take `pg_advisory_xact_lock(hashtext(userId))`
before counting, or turn concurrency into another increment-then-judge counter.
The second option needs a decrement on settle, and a crashed process then leaks
that count permanently, requiring a reconciliation pass. **Trading a
microsecond-wide overshoot for an entire class of crash-leak bugs is the right
side of that deal**, but it is a deliberate trade and worth revisiting if the cap
ever becomes a billing boundary rather than a resource guard.

Other known limits, covered in [`DESIGN.md`](./DESIGN.md#known-gaps):

- **Fixed windows admit up to 2× the nominal rate across a boundary.** A sliding
  window needs a sorted set per user; in Postgres that costs more than it returns.
- **The spend ceiling is measured after the fact**, so the last admitted call of
  the day can overshoot by one call's cost. Pre-authorizing would require
  estimating cost, and cost is only known once the token counts come back.
- **Counters live in Postgres**, adding a few writes per call. The `AiUsageStore`
  port in `store.ts` exists so that moving them to Redis later does not touch
  `guard.ts`.
