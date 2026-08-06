import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const appRoot = fileURLToPath(new URL("../../../", import.meta.url));
const schema = readFileSync(`${appRoot}schema.prisma`, "utf8");
const safetySql = readFileSync(
  `${appRoot}src/demo-ai-app/ai-control/sql/install-safety-contract.sql`,
  "utf8",
);
const packageJson = JSON.parse(
  readFileSync(`${appRoot}package.json`, "utf8"),
) as { scripts?: Record<string, string> };
const safetyVerificationPath = `${appRoot}src/demo-ai-app/ai-control/sql/verify-safety-contract.sql`;

describe("AI control Prisma contract", () => {
  it("defines the three control models and unique idempotency identity", () => {
    expect(schema).toContain("model AiInvocation {");
    expect(schema).toContain("model AiInvocationAttempt {");
    expect(schema).toContain("model AiAttemptSuppressionBucket {");
    expect(schema).toContain("@@unique([userId, operation, idempotencyKey])");
  });

  it("uses Restrict for every direct AI-control User relation", () => {
    const directUserRelations = schema.match(
      /User\s+@relation\(fields: \[userId\], references: \[id\], onDelete: Restrict\)/g,
    );
    expect(directUserRelations).toHaveLength(3);
  });

  it("contains pagination and recovery indexes", () => {
    expect(schema).toContain("@@index([userId, createdAt, id])");
    expect(schema).toContain("@@index([createdAt, id])");
    expect(schema).toContain("@@index([status, leaseExpiresAt])");
    expect(schema).toContain("@@index([userId, startedAt])");
  });
});

describe("checked-in database safety installer", () => {
  it("adds the non-negative credit and state/credit constraints idempotently", () => {
    expect(safetySql).toContain('CHECK ("credits" >= 0)');
    expect(safetySql).toContain('"AiInvocation_state_shape"');
    expect(safetySql).toContain('"AiInvocation_credit_shape"');
    expect(safetySql).toContain("IF NOT EXISTS");
  });

  it("provides a repeatable install-and-verify migration command", () => {
    expect(packageJson.scripts?.["db:ai-control:safety:install"]).toContain(
      "install-safety-contract.sql",
    );
    expect(packageJson.scripts?.["db:ai-control:safety:verify"]).toContain(
      "verify-safety-contract.sql",
    );
    expect(packageJson.scripts?.["db:ai-control:safety:migrate"]).toContain(
      "db:ai-control:safety:install",
    );
    expect(packageJson.scripts?.["db:ai-control:safety:migrate"]).toContain(
      "db:ai-control:safety:verify",
    );
    expect(existsSync(safetyVerificationPath)).toBe(true);

    if (existsSync(safetyVerificationPath)) {
      const verificationSql = readFileSync(safetyVerificationPath, "utf8");
      expect(verificationSql).toContain("convalidated");
      expect(verificationSql).toContain("RAISE EXCEPTION");
      expect(verificationSql).toContain("User_credits_nonnegative");
    }
  });
});
