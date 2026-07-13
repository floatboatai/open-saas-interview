# Animation Agent Runtime

[简体中文](./README.zh-CN.md)

## Overview

The Animation Agent is a durable AI workflow built on Wasp, PostgreSQL, Prisma, and PgBoss. It intentionally keeps the generated animation small while making the execution path observable, resumable, and cost-aware.

## Demo

![Animation Agent Runtime demo](./assets/agent-runtime-demo.gif)

## Execution flow

```text
Prompt Draft -> optional AI optimization -> user edit/re-optimize -> approval
  -> GENERATE
  -> VALIDATE
  -> REPAIR (at most once)
  -> FINALIZE
  -> Video Job: CAPTURING -> TRANSCODING -> UPLOADING -> SUCCEEDED
```

Prompt optimization is a separate durable PgBoss job. The formal Run uses the exact approved encrypted snapshot and marks `OPTIMIZE` as skipped, so the generation worker cannot silently rewrite text after human approval. Each generation step stores an encrypted checkpoint. PgBoss uses at-least-once delivery, so a recovered worker skips completed checkpoints instead of repeating successful model calls.

## Human-in-the-loop prompt review

Initial generation and revisions both begin with an owned `PromptDraft`. The user can optimize, edit, re-optimize, or skip optimization and approve the visible text directly. Only approval creates the formal Run, so the generator model is never called before the user confirms its exact input.

`PromptVersion` stores immutable `ORIGINAL`, `USER_EDIT`, and `AI_OPTIMIZED` decision points. It does not persist every keystroke. While an optimization Job is active, the shared editor is read-only and the client retains the returned Job id until polling observes that exact Job in a terminal state. This closes the dispatch-to-query race without weakening the server-side active-operation check.

The Refine dialog follows the same explicit optimization model but intentionally hides version history. Its encrypted versions and Invocations remain available for recovery, monitoring, cost attribution, and audited administrator access until the 30-day sensitive-content retention job purges them.

## Video export

Successful artifacts can be exported as both WebM and MP4/H.264 with bounded 3/5/10 second and 720p/1080p presets. Playwright records the sandboxed CSP document with all network requests blocked. ffmpeg creates `yuv420p + faststart` MP4; both files are decoded, size checked, SHA-256 hashed, uploaded, and only then atomically published as a successful job.

Progress is persisted from real phases, the worker maintains a PostgreSQL lease, and cancellation closes Chromium and escalates ffmpeg from `SIGTERM` to `SIGKILL`. `VideoObjectStore` supports private local atomic files and S3 signed downloads. Video seconds use a separate immutable reservation ledger and seven-day object retention.

Browser downloads use a short-lived HMAC token bound to the owner and asset. Local files are streamed with `createReadStream` and an awaited `pipeline`, so asynchronous file errors are handled without appending an Express HTML error page to a partial video response. S3 uses the same authorization boundary before issuing a ten-minute signed URL.

## Multi-turn revisions and branches

The runtime supports iterative animation changes without modeling an unbounded chat transcript. Every adjustment creates an immutable `REVISE` child Run that carries:

- The user's current adjustment instruction.
- An encrypted snapshot of the directly selected parent's validated artifact.
- `parentRunId` for the direct edge and `threadId` for the complete version family.

Users can branch from any successful version whose artifact still exists. Submission verifies the source artifact hash and encrypts the complete HTML/CSS/JavaScript snapshot inside the same serializable transaction that checks concurrency, idempotency, and budget. The child therefore remains recoverable if the parent artifact is deleted after submission.

`GENERATE` chooses between an initial generation prompt and a revision prompt. The revision prompt asks for a complete replacement and requires all unspecified structure, timing, interaction, responsive behavior, and accessibility behavior to remain unchanged. Validation, one repair attempt, checkpoint recovery, monitoring, and cost settlement remain identical for both modes.

Refine is a secondary action on the selected validated artifact. It opens a focused dialog rather than keeping another form on the page, and users can optimize explicitly or submit the current instruction unchanged. The dialog retains a stable two-action layout on mobile; cancellation moves to a separate row while optimization is running.

## Architecture

```mermaid
flowchart LR
  User["User / Admin UI"] --> Ops["Wasp queries and actions"]
  Ops --> DB[("PostgreSQL / Prisma")]
  Ops --> Queue["AgentJobQueue"]
  Queue --> PgBoss["Wasp PgBoss adapter"]
  PgBoss --> Worker["Resumable Agent worker"]
  Worker --> Provider["AiProvider / OpenAI"]
  Worker --> Validator["HTML, CSS, JS AST validators"]
  Worker --> DB
  Ops --> VideoQueue["AnimationVideoQueue"]
  VideoQueue --> VideoWorker["Playwright + ffmpeg"]
  VideoWorker --> Store["Local / S3 private objects"]
  VideoWorker --> DB
  Scanner["Reconciler, alert scanner, retention job"] --> DB
  Admin["Admin monitor and audited reveal"] --> Ops
```

PostgreSQL is both the workflow source of truth and the queue durability layer. The Provider and queue interfaces are intentionally narrow so Redis/BullMQ, a separate worker process, or another model provider can be added without changing Run and Step semantics.

## Queue boundary

`AgentJobQueue` isolates workflow code from the current PgBoss implementation. The database-owned `AgentRun` remains the source of truth, and queued runs without a PgBoss id act as a transactional outbox. A recurring reconciler safely resubmits them with the run id as the singleton key.

PgBoss runs inside the Wasp server and is appropriate for this low-volume I/O workload. A future Redis/BullMQ adapter can move workers into an independently scaled process without changing the Agent workflow.

## Security and privacy

- Prompt, optimized prompt, revision base snapshot, checkpoints, and raw provider responses use AES-256-GCM application encryption.
- Validated animation code is restricted to self-contained HTML, CSS, and JavaScript.
- HTML, CSS, and JavaScript are parsed before preview; blocked APIs are not detected by regex alone.
- The preview iframe has `sandbox="allow-scripts"` and a CSP that blocks network, storage-adjacent resources, forms, objects, frames, and navigation.
- Administrators must provide a reason before decrypting content. The action creates an immutable audit log entry.
- A daily job removes encrypted source content after the configured retention period while keeping validated artifacts until user deletion.

## Authorization and observability

User queries and actions enforce ownership on the server; hiding a control in the client is never treated as authorization. Administrators can inspect all Run, Step, Invocation, Prompt Optimization, Video Job, metric, and alert metadata, but cannot use their role to download another user's video. Sensitive reveal actions require a reason and request id and create an immutable `AdminAuditLog` entry before decryption.

The administrator view exposes success rate, P95 provider and rendering latency, token usage, cost, retry rate, queue backlog, active leases, storage bytes, and open alerts. Immediate rules and scheduled scans detect stale heartbeats, queue delays, orphan Invocations, lease recovery, abnormal cost, ledger mismatches, missing video objects, and deduplicate repeated alerts.

## Reliability boundary

The runtime guarantees at-least-once processing, not exactly-once external model billing. If OpenAI returns a response and the server crashes before persisting it, a retry can issue another request. Such unfinished invocations are detected and surfaced as operator alerts.

## Environment variables

| Variable                                    | Purpose                                           | Default example |
| ------------------------------------------- | ------------------------------------------------- | --------------- |
| `AI_AGENT_PROVIDER_MODE`                    | Server-only `openai` or deterministic `fake` mode | `openai`        |
| `AI_AGENT_ENCRYPTION_KEY`                   | Base64-encoded 32-byte AES key                    | Required        |
| `AI_AGENT_ENCRYPTION_KEY_VERSION`           | Stored key version for rotation                   | `1`             |
| `AI_AGENT_OPTIMIZER_MODEL`                  | Server-controlled prompt optimizer model          | `gpt-4o-mini`   |
| `AI_AGENT_GENERATOR_MODEL`                  | Server-controlled animation model                 | `gpt-4o-mini`   |
| `AI_AGENT_DAILY_BUDGET_MICROS`              | Per-user daily cost ceiling                       | `500000`        |
| `AI_AGENT_MAX_RUN_COST_MICROS`              | Reservation for the worst allowed path            | `100000`        |
| `AI_AGENT_MAX_OPTIMIZATION_COST_MICROS`     | Reservation for one Prompt optimization           | `25000`         |
| `AI_AGENT_PROMPT_DRAFT_TTL_HOURS`           | Inactive Draft expiration                         | `24`            |
| `AI_AGENT_INPUT_MICROS_PER_MILLION_TOKENS`  | Input token price used for settlement             | `150000`        |
| `AI_AGENT_OUTPUT_MICROS_PER_MILLION_TOKENS` | Output token price used for settlement            | `600000`        |
| `AI_AGENT_PROVIDER_TIMEOUT_MS`              | Timeout for one model attempt                     | `45000`         |
| `AI_AGENT_RUN_TIMEOUT_MS`                   | End-to-end Run deadline                           | `120000`        |
| `AI_AGENT_RETRY_LIMIT`                      | Retries after the first transient attempt         | `2`             |
| `AI_AGENT_QUEUE_ALERT_SECONDS`              | Queue wait alert threshold                        | `30`            |
| `AI_AGENT_HEARTBEAT_ALERT_SECONDS`          | Stale worker heartbeat threshold                  | `30`            |
| `AI_AGENT_FAILURE_RATE_PERCENT`             | Failure-rate alert threshold                      | `25`            |
| `AI_AGENT_FAILURE_RATE_MIN_RUNS`            | Minimum sample size for failure alerts            | `10`            |
| `AI_AGENT_RETENTION_DAYS`                   | Sensitive-source retention window                 | `30`            |
| `AI_VIDEO_RENDERER_MODE`                    | `playwright` or deterministic `fake` renderer     | `playwright`    |
| `AI_VIDEO_STORAGE_MODE`                     | Private `local` or `s3` object store              | `local`         |
| `AI_VIDEO_DAILY_SECONDS`                    | Per-user daily video duration quota               | `30`            |
| `AI_VIDEO_GLOBAL_CONCURRENCY`               | PostgreSQL-coordinated renderer capacity          | `1`             |
| `AI_VIDEO_RETENTION_DAYS`                   | Published object retention                        | `7`             |

## Local verification

### Database migration

Fresh databases apply the baseline and Agent Runtime migrations in order:

```bash
npx prisma migrate deploy --schema schema.prisma
```

For an existing Open SaaS database that already has the baseline tables but no Prisma migration history, mark only the baseline as applied before deployment:

```bash
npx prisma migrate resolve \
  --applied 20260713080000_baseline_open_saas \
  --schema schema.prisma
npx prisma migrate deploy --schema schema.prisma
```

Do not mark `20260713090000_add_agent_runtime` as applied before its tables exist.

1. Configure `OPENAI_API_KEY` and the `AI_AGENT_*` values from `.env.server.example`.
2. Generate `AI_AGENT_ENCRYPTION_KEY` with `openssl rand -base64 32`.
3. Run `playwright install chromium` and install ffmpeg or configure `AI_VIDEO_FFMPEG_PATH`.
4. Start PostgreSQL and run `npx prisma migrate deploy --schema schema.prisma` from `template/app`.
5. Start the application with `wasp start`.
6. Open `/animations` as a user and `/admin/agent-runtime` as an administrator.
7. Run `npm run typecheck` and `npm test`.
8. Set `TEST_DATABASE_URL` to an already migrated disposable database and run `npm run test:agent-integration`.
9. Set `AI_AGENT_PROVIDER_MODE=fake AI_VIDEO_RENDERER_MODE=fake` for deterministic CI.

For fault verification, stop a worker after queue submission and confirm the reconciler resumes the Run, inject transient/timeout/invalid responses through `FakeAiProvider`, and verify terminal settlement, alert deduplication, cancellation, and checkpoint reuse in PostgreSQL.

CI and local E2E use `AI_AGENT_PROVIDER_MODE=fake` and `AI_VIDEO_RENDERER_MODE=fake`; real OpenAI/Chromium/ffmpeg smoke testing is opt-in and never required for the default unit suite. The verified suite includes 26 unit tests, 16 PostgreSQL integration, authorization, and fault tests, plus the complete Chromium Agent Runtime E2E.

## Design decisions and rationale

| Decision                                          | Why                                                                                                                         | Trade-off                                                                |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| PostgreSQL/PgBoss behind queue interfaces         | Reuses the project's durable store and keeps Redis/BullMQ migration local to an adapter.                                    | Workers currently share the Wasp server lifecycle.                       |
| Fixed workflow instead of a general DAG           | Makes state transitions, recovery, and two-day delivery scope testable.                                                     | Users cannot define arbitrary Agent graphs.                              |
| At-least-once execution with checkpoints          | External model calls and local transactions cannot commit atomically; checkpoints prevent replay after a successful commit. | A crash before checkpoint persistence can still duplicate provider cost. |
| Run rows as a transactional outbox                | Run creation, concurrency checks, and reservation commit together; the reconciler safely dispatches committed rows.         | Dispatch is eventually consistent rather than instantaneous.             |
| Human approval before generation                  | The generator receives exactly the encrypted text the user saw and approved.                                                | Prompt optimization becomes a separate Job and UI state.                 |
| Direct-parent snapshots for revisions             | Bounds tokens and makes replay deterministic while `parentRunId` and `threadId` retain the version tree.                    | This is versioned refinement, not a full chat transcript.                |
| Reserve, settle, and release ledgers              | Advisory locks and worst-path reservation prevent concurrent budget overspend.                                              | Capacity can be temporarily reserved above actual use.                   |
| AST validation, sandbox, and CSP                  | Model-generated HTML and JavaScript require defense in depth.                                                               | The allowlist intentionally rejects some legitimate browser APIs.        |
| AES-GCM plus audited reveal                       | Protects prompts, checkpoints, and raw outputs while preserving operator diagnostics.                                       | Key management and retention jobs remain operational responsibilities.   |
| Playwright plus ffmpeg with dual-file publication | Produces inspectable WebM and broadly compatible MP4 from the real animation.                                               | Chromium and ffmpeg increase deployment size and CPU demand.             |
| Separate AI cost and video-second quotas          | Tokens and rendering capacity are different scarce resources.                                                               | Operators manage two quota policies instead of one.                      |

## Decisions made during implementation

| Boundary found                                                          | Decision and reason                                                                                                                            |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Queue dispatch completed before client polling observed the new Job     | Retain the returned Job id and keep approval locked until that exact Job is terminal, eliminating a short 409 race.                            |
| Custom Wasp API paths are mounted literally                             | Declare `/api/agent-runtime/videos/:assetId/download` explicitly so development proxy and production use one contract.                         |
| Cross-port authenticated downloads triggered preflight gaps             | Issue 60-second owner-bound tokens from an authenticated Action; the download route verifies the capability without exposing the Wasp session. |
| Express `response.download()` errors outlived the handler's `try/catch` | Await `pipeline(createReadStream(path), response)` and destroy a response whose headers were already sent.                                     |
| Deleting an Artifact could detach video history                         | Keep a required Run relation for ownership and history while retaining nullable Artifact provenance and an encrypted rendering snapshot.       |
| Prisma could not decode an advisory lock's `void` result                | Acquire the lock in a materialized CTE and return a typed integer without changing transaction semantics.                                      |
| Renderer tests imported server-only configuration                       | Isolate Renderer and Object Store factories from their interfaces and Fake implementations.                                                    |
| Existing Open SaaS databases had no migration history                   | Add a baseline plus a separate Agent Runtime migration so upgrades avoid destructive resets.                                                   |
| Refine optimization exposed three mobile actions                        | Put cancellation on its own mobile row and keep Optimize/Review in stable columns.                                                             |

## Known limitations and follow-up

Follow-up work includes a Redis/BullMQ adapter, independent workers, multiple providers, webhook alerts, dynamic thresholds, model evaluations, covers/audio, and arbitrary video presets.
