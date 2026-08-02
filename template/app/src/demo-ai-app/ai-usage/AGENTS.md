# AI Usage Controls Agent Instructions

These instructions apply to every file under this directory. The parent
`template/app/AGENTS.md` still applies.

## Before Editing

1. Read `README.md` and `docs/CONTEXT.md`.
2. Read `docs/ARCHITECTURE.md` before changing request flow, transactions,
   state, retries, or billing.
3. Read `docs/DECISIONS.md` before introducing Redis, a queue, a new provider,
   or a different persistence strategy.
4. Read the relevant production file and its closest test. Documentation is not
   a substitute for code inspection.

## Non-Negotiable Invariants

- Do not call the provider before database admission commits.
- Do not let two attempts own one provider call.
- Do not refund an ambiguous provider outcome automatically.
- Keep credit, budget, call state, and stored response updates atomic.
- Use integer micro-US dollars for stored costs. Never use floating-point money.
- Scope idempotency by user, operation, and request ID, and reject a reused key
  when its request hash differs.
- Never log prompts, task descriptions, raw user IDs, secrets, or provider
  credentials.
- Telemetry failure must not change billing or the user-visible result.

If a requirement conflicts with an invariant, stop and record a replacement
decision in `docs/DECISIONS.md` before implementing it.

## Change And Handoff Contract

After changing behavior:

1. Add or update the lowest-cost test that proves the behavior. Use a real
   PostgreSQL integration test for transaction or race guarantees.
2. Update the document selected by the matrix in `README.md`.
3. Update `docs/CONTEXT.md` when the implemented scope, known gaps, or next
   steps change.
4. Run the checks in `docs/TESTING.md` and leave the worktree in an explainable
   state.
5. In the handoff, state what changed, what was verified, and what remains. Do
   not claim a check passed unless it ran in the current worktree.

## Source Ownership

- Keep pure rules in `domain/`.
- Keep use-case sequencing in `application/` behind ports.
- Keep Prisma, OpenAI, Wasp, and logging details in `infrastructure/` or the
  composition roots.
- Keep admin operations read-only. Do not expose prompts, request hashes,
  stored responses, or raw provider payloads to the dashboard.
- Prefer extending an existing port over importing infrastructure into the
  domain or application layer.
- Do not add Redis or MQ as a parallel source of truth. If scale requires one,
  first document how atomicity, reconciliation, and failure recovery will work.
