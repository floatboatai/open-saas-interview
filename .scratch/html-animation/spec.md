# Spec: AI HTML 动画

Status: ready-for-agent

## Problem Statement

已登录用户想用自然语言描述一段动画意图，立刻得到可预览的 HTML 动画，并能事后回看或删掉不满意的结果。当前产品虽有 AI Scheduler 与 Prompt 优化器，但都不产出可预览的 HTML 动画，也没有动画记录。

## Solution

新增独立功能 **HTML 动画**：用户在专用页提交 **动画 Prompt**，系统 **生成** 一份仅含内联 CSS/`@keyframes` 的自包含 **HTML 动画**，用沙箱 **预览**，并持久化为 **动画记录**（含模型产出的 **动画标题**）。同页可浏览历史记录、切换预览、删除记录。需登录；AI 额度规则与 AI Scheduler / Prompt 优化器一致。顶部导航在 Prompt 优化器旁提供入口。

## User Stories

1. As an authenticated user, I want a top-nav item named「HTML 动画」next to「Prompt 优化器」, so that I can open the feature without hunting through other demos.
2. As an authenticated user, I want `/html-animation` to require login, so that anonymous visitors cannot consume AI credits or create records.
3. As an unauthenticated visitor, I want to be redirected to login when opening HTML 动画, so that the auth boundary is clear.
4. As an authenticated user, I want a textarea for my Animation Prompt, so that I can describe the animation I want.
5. As an authenticated user, I want a primary Generate Animation action, so that I can turn my Animation Prompt into an HTML Animation.
6. As an authenticated user, I want empty Animation Prompt submissions to be rejected with a clear message, so that I do not waste a credit on blank input.
7. As an authenticated user, I want excessively long Animation Prompts to be rejected or truncated by a documented limit, so that the system stays reliable.
8. As an authenticated user with remaining credits (or an active subscription), I want Generate Animation to call the model and return an HTML Animation, so that I get a usable previewable artifact.
9. As an authenticated user without subscription and with zero credits, I want Generate Animation to fail with an out-of-credits signal and a path to pricing, so that I understand why generation stopped.
10. As an authenticated user, I want a successful Generate Animation to decrement one credit when I am not subscribed, so that billing matches AI Scheduler / Prompt 优化器.
11. As a subscribed authenticated user, I want Generate Animation not to decrement credits, so that my subscription covers AI usage consistently with other demos.
12. As an authenticated user, I want a failed model call not to create an Animation Record, so that my list is not polluted with empty failures.
13. As an authenticated user, I want a failed model call not to charge a credit when generation did not succeed, so that I am not charged for errors.
14. As an authenticated user, I want the generated HTML Animation to be a self-contained HTML document, so that preview does not depend on external assets.
15. As an authenticated user, I want the HTML Animation to use only inline CSS / `@keyframes` (no `<script>`, no external links), so that the artifact stays a controllable animation rather than a mini-app.
16. As an authenticated user, I want the system to reject or regenerate when the model returns forbidden constructs (script/external resources), so that Preview stays within the agreed tech boundary.
17. As an authenticated user, I want each successful generation to produce an Animation Title automatically, so that my list is scannable without typing a title.
18. As an authenticated user, I want the Animation Record to store Animation Prompt, Animation Title, HTML Animation body, owner, and created time, so that I can revisit what I asked for and what I got.
19. As an authenticated user, I want the current HTML Animation to appear in a sandboxed Preview immediately after generation, so that I can verify the result without leaving the page.
20. As an authenticated user, I want Preview to use a sandbox that does not grant unnecessary capabilities (especially no need for scripts if JS is forbidden), so that malicious or accidental markup is contained.
21. As an authenticated user, I want a list of my Animation Records on the same page, so that I can browse past generations without a second route.
22. As an authenticated user, I want list items to show Animation Title and created time, so that I can find the right record quickly.
23. As an authenticated user, I want to select an Animation Record from the list to load it into Preview, so that I can re-watch older animations.
24. As an authenticated user, I want selecting a record to also surface its Animation Prompt (at least in a secondary read-only area), so that I remember what I asked.
25. As an authenticated user, I want to delete an Animation Record I own, so that I can remove unwanted results.
26. As an authenticated user, I want deleting the currently previewed record to clear or fall back Preview sensibly, so that the UI does not show a deleted animation.
27. As an authenticated user, I want delete to be denied for records I do not own, so that my animations are private.
28. As an authenticated user, I want listing to return only my Animation Records, ordered newest first, so that privacy and recency match expectations.
29. As an authenticated user, I want Generate Animation to be disabled or show loading while in flight, so that I do not double-submit.
30. As an authenticated user, I want Chinese UI copy for the page (aligned with「HTML 动画」nav), so that the product language matches Prompt 优化器.
31. As a product owner, I want HTML 动画 to remain independent from Prompt 优化器 data flow, so that optimizing a prompt is never a required step to generate an animation.
32. As a developer agent, I want a Playwright E2E seam covering generate → preview → list → delete → credit exhaustion, so that acceptance is validated at the highest existing test style in the repo.
33. As an authenticated user, I want navigation between HTML 动画 and Prompt 优化器 without losing unrelated app state unexpectedly, so that the two demos feel like sibling tools.
34. As an authenticated user with many Animation Records, I want the list to remain usable (scroll or reasonable default page size), so that history does not break the layout.
35. As an authenticated user, I want generation errors other than credits (validation, model failure) to show a destructive toast or equivalent, so that failures are actionable.

## Implementation Decisions

- Add a new feature module for HTML 动画, registered like other demo features (route + operations + page), and add a demo nav item「HTML 动画」beside「Prompt 优化器」pointing at `/html-animation`.
- Persist a dedicated Animation Record entity owned by User (do not overload GptResponse). Fields at minimum: id, createdAt, userId, animation prompt text, animation title, HTML animation body.
- Expose a Generate Animation action that: requires auth; validates Animation Prompt; enforces credit/subscription rules consistent with existing AI demos; calls the model; validates tech constraints on returned HTML; creates Animation Record; returns the record (or equivalent DTO) for immediate Preview.
- Expose a query to list the current user’s Animation Records (newest first).
- Expose a delete action scoped to the owning user.
- Model output contract should include both Animation Title and HTML Animation body in one successful generation round-trip (structured output / tool call pattern consistent with other OpenAI demos).
- Prompt the model for self-contained HTML with inline CSS/`@keyframes` only; forbid `<script>` and external URLs/resources.
- Preview via sandboxed iframe (or equivalent); prefer a sandbox without `allow-scripts` given JS is out of scope.
- Credits: check insufficiency before charging; only decrement after a successful generation that persists a record (align with “don’t charge on failure” user expectation; if existing demos differ slightly, prefer not charging on hard failures).
- Reuse existing toast / pricing deep-link UX patterns for HTTP 402.
- Page composition: Animation Prompt input + Generate control; Preview panel; Animation Record list with select + delete.
- No edit-title / notes / separate list route in v1.
- Primary test seam: Playwright E2E (see Testing Decisions). No required new unit-test seam in v1.

## Testing Decisions

- Good tests assert external behavior only (what the user can see and what HTTP outcomes occur), not internal React state or Prisma call graphs.
- Primary module under test: the HTML 动画 user journey at the page/operations boundary via Playwright.
- Prior art: `template/e2e-tests` demo app serial tests (signup/login utils, credit exhaustion, wait for operation request/response, `data-testid` hooks).
- Suggested E2E coverage: open `/html-animation` when authenticated; generate with a short Animation Prompt; assert Preview visible and list shows Animation Title; select another record if multiple; delete a record; after credits exhausted, generation fails with out-of-credits UX.
- Avoid asserting exact HTML markup from the model beyond coarse constraints (e.g. no `<script` in returned body) if flaky; prefer stable UI markers and list/preview presence.
- Mocking OpenAI is optional; follow demo-app precedent (live calls) unless flakiness forces a mock at the operation edge later.

## Out of Scope

- Feeding Optimized Prompt from Prompt 优化器 into HTML 动画 automatically
- Editing Animation Title or adding notes
- Separate “my animations” route
- JS-powered or externally linked animations
- Export/download, sharing public links, collaboration
- Video/GIF rendering, timeline editors, asset uploads
- Admin moderation tooling
- Changing global credit pricing beyond reusing existing rules

## Further Notes

- Domain vocabulary lives in root `CONTEXT.md` under「AI HTML 动画」; prefer those terms in tickets and UI copy.
- Grilling consensus: independent feature; self-contained CSS-only HTML; same-page preview + list; preview + delete; auto Animation Title; auth + credits aligned with other AI demos; nav「HTML 动画」/ `/html-animation`.
- If implementation extracts a pure HTML-constraint validator, tests for it are additive and not required to satisfy this spec’s single primary seam.
