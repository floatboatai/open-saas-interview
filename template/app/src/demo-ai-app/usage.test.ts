import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildIdempotencyKey,
  estimateCostUsd,
  RATE_LIMIT_MAX_CALLS_PER_WINDOW,
  RATE_LIMIT_WINDOW_MS,
} from "./usage.ts";

test("estimateCostUsd computes cost from token counts", () => {
  // gpt-3.5-turbo: $0.50/1M input, $1.50/1M output => 1M + 1M = $2.00
  assert.equal(estimateCostUsd("gpt-3.5-turbo", 1_000_000, 1_000_000), 2);
  // gpt-4o: $5.00/1M input, 0 output => $5.00
  assert.equal(estimateCostUsd("gpt-4o", 1_000_000, 0), 5);
});

test("estimateCostUsd returns null for unknown models instead of guessing", () => {
  assert.equal(estimateCostUsd("some-future-model", 10, 10), null);
});

test("buildIdempotencyKey is deterministic and payload-sensitive", () => {
  const a = buildIdempotencyKey("user-1", "op", { hours: 8 });
  const b = buildIdempotencyKey("user-1", "op", { hours: 8 });
  const differentPayload = buildIdempotencyKey("user-1", "op", { hours: 9 });
  const differentUser = buildIdempotencyKey("user-2", "op", { hours: 8 });

  assert.equal(a, b);
  assert.notEqual(a, differentPayload);
  assert.notEqual(a, differentUser);
});

test("rate limit config is sane", () => {
  assert.ok(RATE_LIMIT_WINDOW_MS > 0);
  assert.ok(RATE_LIMIT_MAX_CALLS_PER_WINDOW.unsubscribed > 0);
  assert.ok(
    RATE_LIMIT_MAX_CALLS_PER_WINDOW.subscribed >
      RATE_LIMIT_MAX_CALLS_PER_WINDOW.unsubscribed,
  );
});
