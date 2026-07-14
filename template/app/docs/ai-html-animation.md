# AI HTML animation generator

AI Animator turns a text prompt into a private, sandboxed HTML animation and
queues an independent Playwright/FFmpeg worker to create MP4 and WebM files.

## Architecture

```text
Browser -> Wasp generateAnimation action -> Animation(GENERATING) + PgBoss job
                                               |
                                               v
                                      Configured AI provider
                                               | -> validated HTML in Postgres
                                               | -> AnimationRender(QUEUED)
                                               v
                                      private preview iframe

Renderer replicas -> lease one DB task -> Playwright frame capture -> FFmpeg
                  -> private S3 objects -> SUCCEEDED -> signed download URLs
```

The web server performs authentication, credit accounting, HTML validation, and
signed-link creation. The action persists and queues generation before
responding, so slow model requests cannot exceed the browser RPC timeout. A
lightweight PgBoss job performs the network-bound AI request and the details
page polls the stored state. CPU-heavy Chromium and FFmpeg work is isolated in
`template/animation-renderer`; run at least two replicas in production. Replicas
atomically claim work with `FOR UPDATE SKIP LOCKED` and renew a lease while
rendering, so a crashed process does not permanently lose a task.

## Data and state

`Animation` belongs to one `User` and stores the prompt, model/provider audit
fields, system prompt version, output HTML, 1–10 second duration, 1920×1080
canvas, idempotency key, and generation state.

Generation states:

- `GENERATING`: credit is reserved and the provider request is running.
- `PREVIEW_READY`: validated HTML is saved and a render task exists.
- `GENERATION_FAILED`: the provider or validator failed; a reserved credit was
  refunded.

`AnimationRender` is a one-to-one task that produces MP4, WebM, and poster keys.
Its states are `QUEUED`, `RENDERING`, `SUCCEEDED`, `FAILED`, and `DELETING`.
Automatic attempts use exponential delays and stop after three attempts. A
manual render retry resets the attempt budget and never consumes a credit.

The AI generation PgBoss job has a five-minute execution limit. A separate
recovery job runs every ten minutes and refunds reservations still in
`GENERATING` after 15 minutes. This protects users if the web process exits
during a provider request.

## AI provider and system prompt

Business logic depends on `AnimationModelProvider`. The OpenAI adapter uses the
Responses API with Zod Structured Outputs and `omni-moderation-latest`. The
Alibaba Cloud Model Studio adapter uses its OpenAI-compatible Chat Completions
endpoint, JSON mode, and a separate safety-classification request. Both stay
behind the same interface; operations and pages do not access provider SDKs.

If generated HTML fails the server validator, the generation job makes one
bounded regeneration attempt with the validator's safe error summary. This is
useful for recoverable model mistakes such as CSS `url(...)`; a second invalid
result fails normally and refunds the reserved credit.

The versioned system prompt requires a complete standalone document and allows
only HTML, CSS, SVG, Canvas, Web Animations, and the built-in Anime.js 3.2.2.
The stored `systemPromptVersion`, provider, and model make output auditable.

Environment variables:

```dotenv
OPENAI_API_KEY=sk-...
AI_PROVIDER=openai
AI_ANIMATION_MODEL=gpt-5.6-terra
AI_ANIMATION_MAX_DURATION_MS=10000
AI_ANIMATION_MAX_HTML_BYTES=262144
AI_ANIMATION_MOCK_MODE=false
```

Alibaba Cloud can be configured directly or through an exported Model Studio
workspace CSV. The CSV remains outside the repository and the key is never sent
to the browser or written to application logs:

```dotenv
AI_PROVIDER=aliyun
AI_ANIMATION_MODEL=qwen-plus
DASHSCOPE_API_KEY=sk-...
DASHSCOPE_BASE_URL=https://WORKSPACE.cn-beijing.maas.aliyuncs.com/compatible-mode/v1

# Alternative to the two variables above:
DASHSCOPE_CONFIG_CSV=/absolute/path/to/model-studio-api-key.csv
```

For a dedicated workspace endpoint, the API key and endpoint must belong to the
same workspace. Keep the CSV outside source control and restrict its filesystem
permissions in production.

`AI_ANIMATION_MOCK_MODE=true` is only for deterministic E2E tests and must not
be enabled in production.

## Security model

Generated HTML is untrusted. The server parses its AST and rejects external
resources, forms, navigation, event attributes, frames, media, CSS imports,
network APIs, workers, storage, cookies, popups, and dynamic imports. It also
limits output bytes and DOM nodes.

The preview uses `sandbox="allow-scripts"` without `allow-same-origin`, a strict
CSP, no referrer, and a narrow `postMessage` protocol. Anime.js is injected from
the pinned application dependency; generated code cannot choose a CDN or npm
package. The parent verifies `event.source`, and the child accepts commands only
from its parent.

Renderer containers must run as a non-root user with CPU/memory/process limits,
an ephemeral filesystem, no public ingress, and blocked outbound network. The
Playwright context additionally blocks every request and service worker. Do not
give generated pages direct AWS or database credentials.

## Playback and deterministic video

The injected runtime tracks CSS/Web Animations and Anime.js instances. It
supports `PLAY`, `PAUSE`, `RESUME`, `SEEK`, `RESTART`, and `GET_STATE` commands.
The renderer pauses real time and seeks to `frame / 30 * 1000`, capturing up to
300 PNG frames for a ten-second animation.

FFmpeg outputs:

- MP4: H.264 (`libx264`), CRF 18, `yuv420p`, 30fps, fast-start metadata.
- WebM: VP9 (`libvpx-vp9`), CRF 30, `yuv420p`, 30fps.
- Poster: frame zero as PNG.

FFmpeg builds, H.264 patent pools, codec licensing, and distribution obligations
vary by build and jurisdiction. Complete a commercial licensing review before
shipping the production image.

## Operations and authorization

| Operation                  | Behavior                                   |
| -------------------------- | ------------------------------------------ |
| `generateAnimation`        | Validate, reserve credit, save and enqueue |
| `getAnimations`            | Cursor-paginated records owned by caller   |
| `getAnimation`             | Owned record with current render           |
| `retryAnimationGeneration` | New generation from a failed record        |
| `retryAnimationRender`     | Requeue failed video without charging      |
| `renameAnimation`          | Update an owned title                      |
| `deleteAnimation`          | Remove S3 files, render, and animation     |
| `getAnimationDownloadUrls` | 15-minute MP4 and WebM S3 URLs             |

Every operation requires a logged-in user and validates ownership on the
server. Anonymous requests return `401`; missing/cross-account records return
`404`; invalid state transitions return `409`; exhausted non-subscriber credits
return `402`.

Idempotency is enforced by a unique `(userId, idempotencyKey)` pair. Active and
cancel-at-period-end subscribers are not charged. Other users atomically reserve
one credit before generation; provider and validation failures refund it once.

## Worker deployment

The worker needs the same database and S3 configuration as the web app:

```dotenv
DATABASE_URL=postgresql://...
AWS_S3_REGION=us-east-1
AWS_S3_IAM_ACCESS_KEY=...
AWS_S3_IAM_SECRET_KEY=...
AWS_S3_FILES_BUCKET=...
ANIMATION_WORKER_CONCURRENCY=1
ANIMATION_WORKER_POLL_MS=2000
ANIMATION_WORKER_LEASE_MS=120000
ANIMATION_WORKER_PORT=8080
FFMPEG_PATH=ffmpeg
```

For local development without S3, use the filesystem adapter. It writes files
under the application's `public/generated-animations` directory and returns
localhost download URLs. It is intentionally not suitable for production:

```dotenv
ANIMATION_STORAGE_DRIVER=local
ANIMATION_LOCAL_STORAGE_DIR=/absolute/path/to/template/app/public/generated-animations
ANIMATION_LOCAL_STORAGE_PUBLIC_URL=http://localhost:3000/generated-animations
```

Build from the `template` directory so the shared runtime can be copied:

```bash
docker build -f animation-renderer/Dockerfile -t animation-renderer .
docker run --env-file animation-renderer/.env -p 8080:8080 animation-renderer
```

`GET /health` verifies polling freshness and database connectivity. `GET
/metrics` exposes active, completed, failed, and last-poll metrics. Alert on a
non-200 health check, increasing failures, growing queue age, or tasks exhausting
three attempts.

Use private S3 access, server-side encryption, bucket lifecycle/versioning as
required, and an IAM policy limited to the `animations/` prefix. Generated files
are retained until the user deletes the animation.

## Development and tests

Apply the checked-in migration and start the app:

```bash
cd template/app
wasp start db
wasp db migrate-dev
wasp start
```

Run application tests and checks:

```bash
npm exec vitest run
npm exec tsc --noEmit -p tsconfig.src.json
```

Run Worker tests:

```bash
cd ../animation-renderer
npm install
npm run typecheck
npm test
```

Install Chromium and FFmpeg locally before the opt-in integration test:

```bash
npx playwright install chromium
RUN_RENDERER_INTEGRATION=true npm test
```

For application E2E, start Wasp with
`AI_ANIMATION_MOCK_MODE=true SKIP_EMAIL_VERIFICATION_IN_DEV=true`, then run
`npm run e2e:playwright` from `template/e2e-tests`.

Future extensions can add user-uploaded assets, plan-specific 720p/1080p
profiles, retention quotas, version history, batch renders, audio, or additional
AI providers without changing the ownership and task state contracts.
