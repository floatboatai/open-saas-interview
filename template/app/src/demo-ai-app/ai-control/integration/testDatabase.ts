import type { PrismaClient } from "@prisma/client";

const REQUIRED_DATABASE_SUFFIX = "_ai_control_test";

export function parseAiTestDatabaseUrl(raw: string | undefined): {
  url: string;
  databaseName: string;
} {
  if (!raw) {
    throw new Error("AI_TEST_DATABASE_URL is required");
  }
  const parsed = new URL(raw);
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("AI_TEST_DATABASE_URL must use PostgreSQL");
  }
  const databaseName = decodeURIComponent(parsed.pathname.slice(1));
  if (!databaseName.endsWith(REQUIRED_DATABASE_SUFFIX)) {
    throw new Error(
      `AI_TEST_DATABASE_URL database must end with ${REQUIRED_DATABASE_SUFFIX}`,
    );
  }
  return { url: raw, databaseName };
}

export async function verifyConnectedTestDatabase(
  db: PrismaClient,
  expectedDatabaseName: string,
): Promise<{
  databaseName: string;
  schemaName: string;
  backendPid: number;
  version: string;
}> {
  const rows = await db.$queryRaw<
    Array<{
      databaseName: string;
      schemaName: string;
      backendPid: number;
      version: string;
    }>
  >`
    SELECT
      current_database() AS "databaseName",
      current_schema() AS "schemaName",
      pg_backend_pid() AS "backendPid",
      version() AS "version"
  `;
  const identity = rows[0];
  if (
    !identity ||
    identity.databaseName !== expectedDatabaseName ||
    !identity.databaseName.endsWith(REQUIRED_DATABASE_SUFFIX)
  ) {
    throw new Error(
      "Connected database failed the AI integration safety guard",
    );
  }
  return identity;
}
