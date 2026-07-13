import { describe, expect, it, vi } from "vitest";
import { LocalJobHandleRegistry } from "./queue-registry";

describe("PgBoss Agent job queue", () => {
  it("uses a retained PgBoss cancellation handle", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    const registry = new LocalJobHandleRegistry();

    registry.register("job-1", { cancel });
    await registry.cancel("job-1");

    expect(cancel).toHaveBeenCalledOnce();
  });

  it("keeps cancellation idempotent when no local job handle exists", async () => {
    const registry = new LocalJobHandleRegistry();

    await expect(registry.cancel("unknown-job")).resolves.toBeUndefined();
  });
});
