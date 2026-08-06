import { describe, expect, it } from "vitest";
import {
  isCommitOutcomeUnknown,
  isDefiniteTransactionAbort,
  isRetryableDatabaseError,
  postgresErrorCode,
} from "./databaseErrors";

describe("database error classification", () => {
  it("reads PostgreSQL codes from Prisma known-request metadata", () => {
    const error = {
      code: "P2010",
      meta: {
        code: "55P03",
        message: "canceling statement due to lock timeout",
      },
    };

    expect(postgresErrorCode(error)).toBe("55P03");
    expect(isDefiniteTransactionAbort(error)).toBe(true);
  });

  it("recognizes a statement timeout as a definite rollback", () => {
    expect(
      isDefiniteTransactionAbort({
        code: "P2010",
        meta: { code: "57014" },
      }),
    ).toBe(true);
  });

  it("does not treat a dropped connection as proof of rollback", () => {
    const error = {
      code: "P1001",
      message: "Can't reach database server",
    };
    expect(isDefiniteTransactionAbort(error)).toBe(false);
    expect(isCommitOutcomeUnknown(error)).toBe(true);
  });

  it("does not disguise application invariants as commit ambiguity", () => {
    expect(isCommitOutcomeUnknown(new Error("Attempt link CAS failed"))).toBe(
      false,
    );
  });

  it("retries database serialization/pool errors but not application bugs", () => {
    expect(isRetryableDatabaseError({ code: "P2034" })).toBe(true);
    expect(isRetryableDatabaseError({ code: "P2024" })).toBe(true);
    expect(isRetryableDatabaseError(new TypeError("bad mapping"))).toBe(false);
  });
});
