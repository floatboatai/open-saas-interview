import { afterAll, describe, expect, it } from "vitest";
import { createTestPool } from "./serverTestInfrastructure";

const pool = createTestPool();

afterAll(async () => {
  await pool.end();
});

describe("isolated PostgreSQL test database", () => {
  it("connects only to the explicitly named local test database", async () => {
    const result = await pool.query<{
      database_name: string;
    }>(`
      SELECT current_database() AS database_name
    `);

    expect(result.rows).toEqual([
      {
        database_name: "open_saas_ai_cost_test",
      },
    ]);
  });

  it("rolls back test-owned writes", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`
        CREATE TABLE slice_zero_rollback_probe (
          id integer PRIMARY KEY
        )
      `);
      await client.query("ROLLBACK");

      const result = await client.query<{ relation: string | null }>(
        "SELECT to_regclass('public.slice_zero_rollback_probe') AS relation",
      );
      expect(result.rows[0]?.relation).toBeNull();
    } finally {
      client.release();
    }
  });
});
