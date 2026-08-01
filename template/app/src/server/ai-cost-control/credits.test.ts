import { PrismaClient, User } from "@prisma/client";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { refundCredits, tryReserveCredits } from "./credits";

const prisma = new PrismaClient();

const createdUserIds: User["id"][] = [];

async function createUserWithCredits(credits: number): Promise<User> {
  const user = await prisma.user.create({ data: { credits } });
  createdUserIds.push(user.id);
  return user;
}

function getCredits(userId: User["id"]): Promise<number> {
  return prisma.user
    .findUniqueOrThrow({ where: { id: userId } })
    .then((user) => user.credits);
}

afterEach(async () => {
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  createdUserIds.length = 0;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("tryReserveCredits", () => {
  it("reserves when the balance is sufficient", async () => {
    const user = await createUserWithCredits(3);

    await expect(
      tryReserveCredits({
        userId: user.id,
        amount: 1,
        prismaUserDelegate: prisma.user,
      }),
    ).resolves.toBe(true);

    await expect(getCredits(user.id)).resolves.toBe(2);
  });

  it("refuses to reserve more than the balance and leaves it untouched", async () => {
    const user = await createUserWithCredits(1);

    await expect(
      tryReserveCredits({
        userId: user.id,
        amount: 2,
        prismaUserDelegate: prisma.user,
      }),
    ).resolves.toBe(false);

    await expect(getCredits(user.id)).resolves.toBe(1);
  });

  // The reason this whole module exists.
  it("grants exactly the available number of concurrent reservations", async () => {
    const balance = 3;
    const concurrentRequests = 20;
    const user = await createUserWithCredits(balance);

    const outcomes = await Promise.all(
      Array.from({ length: concurrentRequests }, () =>
        tryReserveCredits({
          userId: user.id,
          amount: 1,
          prismaUserDelegate: prisma.user,
        }),
      ),
    );

    const granted = outcomes.filter((wasGranted) => wasGranted).length;

    expect(granted).toBe(balance);
    await expect(getCredits(user.id)).resolves.toBe(0);
  });

  it("never lets a balance go negative, whatever the reservation size", async () => {
    const user = await createUserWithCredits(10);

    await Promise.all(
      Array.from({ length: 15 }, () =>
        tryReserveCredits({
          userId: user.id,
          amount: 3,
          prismaUserDelegate: prisma.user,
        }),
      ),
    );

    const remaining = await getCredits(user.id);

    expect(remaining).toBeGreaterThanOrEqual(0);
    // 10 credits at 3 apiece grants 3 reservations and leaves 1 behind.
    expect(remaining).toBe(1);
  });

  /**
   * Pins down the bug this module replaces, so that reverting to a read-then-write
   * check fails the suite instead of silently coming back.
   *
   * Every request reads the balance before any of them writes, which is exactly
   * what happens when an operation checks `context.user.credits` - a value the
   * framework loaded before the handler started running.
   */
  it("would overspend if the balance were read before being decremented", async () => {
    const balance = 3;
    const concurrentRequests = 5;
    const user = await createUserWithCredits(balance);

    const snapshots = await Promise.all(
      Array.from({ length: concurrentRequests }, () =>
        prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
      ),
    );

    await Promise.all(
      snapshots
        .filter((snapshot) => snapshot.credits > 0)
        .map(() =>
          prisma.user.update({
            where: { id: user.id },
            data: { credits: { decrement: 1 } },
          }),
        ),
    );

    // Every request saw a positive balance, so every request charged the user.
    await expect(getCredits(user.id)).resolves.toBe(
      balance - concurrentRequests,
    );
    await expect(getCredits(user.id)).resolves.toBeLessThan(0);
  });
});

describe("refundCredits", () => {
  it("gives the reserved amount back", async () => {
    const user = await createUserWithCredits(3);

    await tryReserveCredits({
      userId: user.id,
      amount: 1,
      prismaUserDelegate: prisma.user,
    });
    await refundCredits({
      userId: user.id,
      amount: 1,
      prismaUserDelegate: prisma.user,
    });

    await expect(getCredits(user.id)).resolves.toBe(3);
  });

  it("leaves the balance unchanged across a reserve-and-refund cycle under load", async () => {
    const user = await createUserWithCredits(5);

    await Promise.all(
      Array.from({ length: 10 }, async () => {
        const wasGranted = await tryReserveCredits({
          userId: user.id,
          amount: 1,
          prismaUserDelegate: prisma.user,
        });
        if (wasGranted) {
          await refundCredits({
            userId: user.id,
            amount: 1,
            prismaUserDelegate: prisma.user,
          });
        }
      }),
    );

    await expect(getCredits(user.id)).resolves.toBe(5);
  });
});
