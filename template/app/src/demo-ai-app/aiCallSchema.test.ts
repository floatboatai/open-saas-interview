import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const schemaPath = fileURLToPath(
  new URL("../../schema.prisma", import.meta.url),
);

async function readNormalizedSchema(): Promise<string> {
  const schema = await readFile(schemaPath, "utf8");
  return schema.replace(/\s+/g, " ").trim();
}

describe("AiCall schema contract", () => {
  it("defines the lifecycle enums", async () => {
    const schema = await readNormalizedSchema();

    expect(schema).toContain(
      "enum AiCallStatus { IN_PROGRESS SUCCEEDED FAILED REJECTED }",
    );
    expect(schema).toContain(
      "enum AiCallRejectionReason { QUOTA RATE_LIMIT CONCURRENCY_LIMIT }",
    );
  });

  it("keeps the user owner required and restricts deletion", async () => {
    const schema = await readNormalizedSchema();

    expect(schema).toContain(
      "user User @relation(fields: [userId], references: [id], onDelete: Restrict)",
    );
    expect(schema).toMatch(/\buserId\s+String\b/);
    expect(schema).toContain("aiCalls AiCall[]");
  });

  it("enforces idempotency identity and successful-result uniqueness", async () => {
    const schema = await readNormalizedSchema();

    expect(schema).toContain("@@unique([userId, operation, idempotencyKey])");
    expect(schema).toMatch(/\bgptResponseId\s+String\?\s+@unique\b/);
    expect(schema).toContain("aiCall AiCall?");
  });

  it("declares the control-path indexes", async () => {
    const schema = await readNormalizedSchema();

    expect(schema).toContain("@@index([userId, startedAt])");
    expect(schema).toContain("@@index([userId, status, createdAt])");
    expect(schema).toContain("@@index([status, leaseExpiresAt])");
  });
});
