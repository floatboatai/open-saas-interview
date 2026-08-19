# AI Cost & Abuse Control

This module wraps AI operations with production-style guardrails:

- **Quota checks** for free users (`User.credits`) vs subscribed users
- **Rate limiting** via PostgreSQL-backed fixed windows (`RateLimitBucket`)
- **Idempotency keys** to prevent duplicate charges on double-clicks
- **Usage logs** for admin auditing (`AiUsageLog`)

## Usage

Wrap any AI action with `withAiGuard()`:

```ts
return withAiGuard({
  options: {
    user: context.user,
    action: AI_ACTIONS.GENERATE_GPT_RESPONSE,
    idempotencyKey,
    requestMeta: { hours },
  },
  rawInput: { hours },
  execute: async () => ({ result, tokensUsed }),
  afterSuccess: async (tx, result) => {
    // persist business side-effects in the same transaction
  },
});
```

## Limits

| User type | Rate limit |
|-----------|------------|
| Free | 5 requests / minute |
| Subscribed | 30 requests / minute |

## Admin

Open `/admin/ai-usage` to inspect logs, filter by status/email, and review failed or rate-limited calls.

## Testing

```bash
cd template/app
npx vitest run src/ai-guard/ai-guard.test.ts
```

## Future work

- Swap DB rate limiting for Redis `INCR` + `EXPIRE`
- Token-based billing using `tokensUsed`
- Per-IP global throttling for anonymous endpoints
