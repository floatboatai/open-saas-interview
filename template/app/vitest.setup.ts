import { existsSync } from "node:fs";

// These tests run against a real Postgres rather than a mocked Prisma client,
// because what they verify is precisely the behaviour a mock cannot reproduce:
// row-level locking and the atomicity of a guarded UPDATE. A mock would happily
// report that concurrent reservations are safe when they are not.
//
// The database is the same one the app uses, so reuse its connection string.
const SERVER_ENV_FILE = ".env.server";

if (existsSync(SERVER_ENV_FILE)) {
  process.loadEnvFile(SERVER_ENV_FILE);
}

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL is not set. Start the database and create .env.server " +
      "(see .env.server.example) before running the server tests.",
  );
}
