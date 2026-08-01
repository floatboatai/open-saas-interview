import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createDbRateLimiter } from "./rateLimit";

const prisma = new PrismaClient();
const rateLimiter = createDbRateLimiter(prisma.rateLimitCounter);

const WINDOW_MS = 60_000;

const usedSubjects: string[] = [];

/** A fresh subject per test, so tests never share a counter row. */
function newSubject(): string {
  const subject = `test:${randomUUID()}`;
  usedSubjects.push(subject);
  return subject;
}

afterEach(async () => {
  await prisma.rateLimitCounter.deleteMany({
    where: { subject: { in: usedSubjects } },
  });
  usedSubjects.length = 0;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("createDbRateLimiter", () => {
  it("allows requests up to the limit and blocks the next one", async () => {
    const subject = newSubject();
    const now = new Date("2026-08-01T10:00:00.000Z");

    for (let attempt = 1; attempt <= 3; attempt++) {
      const result = await rateLimiter.consume({
        subject,
        limit: 3,
        windowMs: WINDOW_MS,
        now,
      });
      expect(result.isAllowed).toBe(true);
      expect(result.remaining).toBe(3 - attempt);
    }

    const blocked = await rateLimiter.consume({
      subject,
      limit: 3,
      windowMs: WINDOW_MS,
      now,
    });

    expect(blocked.isAllowed).toBe(false);
    expect(blocked.remaining).toBe(0);
  });

  it("reports how long until the window rolls over", async () => {
    const subject = newSubject();
    // 20 seconds into a 60 second window, so 40 seconds are left.
    const now = new Date("2026-08-01T10:00:20.000Z");

    const result = await rateLimiter.consume({
      subject,
      limit: 1,
      windowMs: WINDOW_MS,
      now,
    });

    expect(result.retryAfterSeconds).toBe(40);
  });

  it("starts a fresh allowance in the next window", async () => {
    const subject = newSubject();
    const firstWindow = new Date("2026-08-01T10:00:30.000Z");
    const nextWindow = new Date("2026-08-01T10:01:30.000Z");

    await rateLimiter.consume({
      subject,
      limit: 1,
      windowMs: WINDOW_MS,
      now: firstWindow,
    });
    const blocked = await rateLimiter.consume({
      subject,
      limit: 1,
      windowMs: WINDOW_MS,
      now: firstWindow,
    });
    const afterRollover = await rateLimiter.consume({
      subject,
      limit: 1,
      windowMs: WINDOW_MS,
      now: nextWindow,
    });

    expect(blocked.isAllowed).toBe(false);
    expect(afterRollover.isAllowed).toBe(true);
  });

  it("keeps separate allowances for separate subjects", async () => {
    const now = new Date("2026-08-01T10:00:00.000Z");
    const busySubject = newSubject();
    const quietSubject = newSubject();

    await rateLimiter.consume({
      subject: busySubject,
      limit: 1,
      windowMs: WINDOW_MS,
      now,
    });
    const busyBlocked = await rateLimiter.consume({
      subject: busySubject,
      limit: 1,
      windowMs: WINDOW_MS,
      now,
    });
    const quietAllowed = await rateLimiter.consume({
      subject: quietSubject,
      limit: 1,
      windowMs: WINDOW_MS,
      now,
    });

    expect(busyBlocked.isAllowed).toBe(false);
    expect(quietAllowed.isAllowed).toBe(true);
  });

  /**
   * The counter row is the lock, so a burst has to be counted exactly once per
   * request. Losing increments here would let a client past the limit, which is
   * the same class of bug as an unguarded credit decrement.
   */
  it("counts every request in a concurrent burst exactly once", async () => {
    const subject = newSubject();
    const now = new Date("2026-08-01T10:00:00.000Z");
    const burstSize = 25;
    const limit = 10;

    const results = await Promise.all(
      Array.from({ length: burstSize }, () =>
        rateLimiter.consume({ subject, limit, windowMs: WINDOW_MS, now }),
      ),
    );

    const allowed = results.filter((result) => result.isAllowed).length;
    const counter = await prisma.rateLimitCounter.findUniqueOrThrow({
      where: {
        subject_windowStart: {
          subject,
          windowStart: new Date("2026-08-01T10:00:00.000Z"),
        },
      },
    });

    expect(allowed).toBe(limit);
    expect(counter.count).toBe(burstSize);
  });
});
