import { describe, expect, it, vi } from "vitest";
import { createControlledUserDeletionHandler } from "./controlledUserDeletion";

describe("controlled User deletion action", () => {
  it("requires an administrator and never calls the repository otherwise", async () => {
    const deleteUserControlled = vi.fn();
    const handler = createControlledUserDeletionHandler({
      deleteUserControlled,
    });

    await expect(
      handler({ userId: crypto.randomUUID() }, { user: null }),
    ).rejects.toMatchObject({ statusCode: 401 });
    await expect(
      handler(
        { userId: crypto.randomUUID() },
        { user: { id: crypto.randomUUID(), isAdmin: false } },
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(deleteUserControlled).not.toHaveBeenCalled();
  });

  it("rejects self-deletion before entering the repository", async () => {
    const adminId = crypto.randomUUID();
    const deleteUserControlled = vi.fn();
    const handler = createControlledUserDeletionHandler({
      deleteUserControlled,
    });

    await expect(
      handler({ userId: adminId }, { user: { id: adminId, isAdmin: true } }),
    ).rejects.toMatchObject({
      statusCode: 409,
      data: { code: "CONTROLLED_USER_DELETE_SELF_FORBIDDEN" },
    });
    expect(deleteUserControlled).not.toHaveBeenCalled();
  });

  it("maps running work and missing users to stable errors", async () => {
    const admin = { id: crypto.randomUUID(), isAdmin: true };
    const targetId = crypto.randomUUID();
    const deleteUserControlled = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "REJECTED_RUNNING",
        runningInvocationCount: 2,
      })
      .mockResolvedValueOnce({ kind: "NOT_FOUND" });
    const handler = createControlledUserDeletionHandler({
      deleteUserControlled,
    });

    await expect(
      handler({ userId: targetId }, { user: admin }),
    ).rejects.toMatchObject({
      statusCode: 409,
      data: {
        code: "CONTROLLED_USER_DELETE_RUNNING",
        runningInvocationCount: 2,
      },
    });
    await expect(
      handler({ userId: targetId }, { user: admin }),
    ).rejects.toMatchObject({
      statusCode: 404,
      data: { code: "CONTROLLED_USER_DELETE_NOT_FOUND" },
    });
  });

  it("returns a minimal deletion receipt", async () => {
    const admin = { id: crypto.randomUUID(), isAdmin: true };
    const targetId = crypto.randomUUID();
    const deleteUserControlled = vi.fn().mockResolvedValue({ kind: "DELETED" });
    const handler = createControlledUserDeletionHandler({
      deleteUserControlled,
    });

    await expect(
      handler({ userId: targetId }, { user: admin }),
    ).resolves.toEqual({
      userId: targetId,
      deleted: true,
    });
    expect(deleteUserControlled).toHaveBeenCalledWith(targetId);
  });
});
