## Summary

Adds a reusable **AI cost & abuse control** layer for Open SaaS demo AI operations.

- Introduces `withAiGuard()` to centralize quota checks, rate limiting, idempotency, and usage logging
- Protects `generateGptResponse` from duplicate charges, rapid retries, and unlogged OpenAI calls
- Adds Admin dashboard at `/admin/ai-usage` for auditing AI requests
- Shows live quota/rate-limit status on the Demo App page

## Problem

The existing demo AI flow only decremented `User.credits` after OpenAI succeeded. It had no:

- per-minute throttling
- idempotency for double-clicks / retries
- structured audit trail for admin review
- unified guard for future AI features

## Solution

### Architecture

```
Client → generateGptResponse → withAiGuard()
                                 ├─ idempotency cache (AiUsageLog)
                                 ├─ rate limit (RateLimitBucket)
                                 ├─ quota check (User.credits / subscription)
                                 ├─ OpenAI execute()
                                 └─ transaction: credits + GptResponse + success log
```

### Data model

- `AiUsageLog`: action, status, tokens, credits, latency, idempotency key, cached response
- `RateLimitBucket`: fixed 1-minute window counters per user/action

### Limits

| User | Rate limit | Credits |
|------|------------|---------|
| Free | 5/min | 1 credit per successful call |
| Subscribed | 30/min | unlimited |

## Design trade-offs

1. **DB-backed rate limiting instead of Redis**
   - Keeps deployment simple for the template
   - Good enough for interview/demo scale
   - Interface is isolated in `rateLimiter.ts` for future Redis swap

2. **Charge credits only after OpenAI success**
   - Preserves existing product behavior
   - Failed model calls do not consume credits

3. **Idempotency key optional but recommended**
   - Backward compatible with older clients
   - Demo app now sends `crypto.randomUUID()` per generation attempt

4. **Guard is action-scoped, not global middleware**
   - Explicit and easy to explain in code review
   - Future AI actions can opt in with one wrapper

## Testing

Manual:

1. Login as free user → generate schedule → credits decrease by 1
2. Double-click Generate quickly → second request returns cached result or 409
3. Trigger >5 requests/min → receive HTTP 429 toast
4. Login as admin → open `/admin/ai-usage` → verify logs

Automated:

```bash
cd template/app
npx vitest run src/ai-guard/ai-guard.test.ts
```

## Follow-ups

- Redis sliding-window limiter
- Token-based billing using `tokensUsed`
- Admin charts for daily AI spend
- Extend `withAiGuard()` to future HTML animation / prompt optimizer actions
