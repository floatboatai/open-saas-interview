import { describe, expect, it } from "vitest";
import {
  createBarrier,
  createCountingAsyncStub,
  requireLocalTestDatabaseUrl,
} from "./serverTestInfrastructure";

describe("server test infrastructure", () => {
  it.each([
    "postgresql://postgres:postgres@127.0.0.1:15435/open_saas_ai_cost_test",
    "postgres://postgres:postgres@localhost:5432/test_ai_calls",
  ])("accepts an explicit local test database: %s", (databaseUrl) => {
    expect(requireLocalTestDatabaseUrl(databaseUrl).hostname).toMatch(
      /^(127\.0\.0\.1|localhost)$/,
    );
  });

  it.each([
    undefined,
    "",
    "mysql://root@127.0.0.1/open_saas_test",
    "postgresql://postgres@example.com/open_saas_test",
    "postgresql://postgres@127.0.0.1/postgres",
    "postgresql://postgres@127.0.0.1/open_saas",
  ])("rejects an unsafe test database target: %s", (databaseUrl) => {
    expect(() => requireLocalTestDatabaseUrl(databaseUrl)).toThrow();
  });

  it("releases all participants without fixed sleeps", async () => {
    const barrier = createBarrier(2);
    const arrivals: string[] = [];

    await Promise.all([
      barrier.wait().then(() => arrivals.push("first")),
      barrier.wait().then(() => arrivals.push("second")),
    ]);

    expect(arrivals).toHaveLength(2);
  });

  it.each([0, -1, 1.5])("rejects an invalid barrier size: %s", (size) => {
    expect(() => createBarrier(size)).toThrow(
      "Barrier participants must be a positive integer",
    );
  });

  it("counts overlapping provider calls deterministically", async () => {
    const barrier = createBarrier(2);
    const provider = createCountingAsyncStub(async (value: string) => {
      await barrier.wait();
      return value.toUpperCase();
    });

    await expect(
      Promise.all([provider.call("first"), provider.call("second")]),
    ).resolves.toEqual(["FIRST", "SECOND"]);
    expect(provider.calls).toBe(2);
    expect(provider.maxActive).toBe(2);
    expect(provider.active).toBe(0);
  });
});
