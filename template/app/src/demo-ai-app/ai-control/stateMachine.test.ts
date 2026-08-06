import { describe, expect, it } from "vitest";
import {
  FinalizerInvariantError,
  planLockedFinalizer,
  resolveInitialFinalizerLockMiss,
} from "./stateMachine";

const runningReserved = {
  status: "RUNNING" as const,
  creditStatus: "RESERVED" as const,
  creditAmount: 1,
  responseId: null,
};

describe("planLockedFinalizer", () => {
  it("consumes a reserved credit on success", () => {
    expect(
      planLockedFinalizer(runningReserved, {
        kind: "SUCCESS",
        responseId: "response-1",
      }),
    ).toEqual({
      status: "SUCCEEDED",
      creditStatus: "CONSUMED",
      creditDelta: 0,
      responseId: "response-1",
      errorCode: null,
    });
  });

  it.each([
    ["PROVIDER_REJECTED", "FAILED"],
    ["PROVIDER_OUTPUT_INVALID", "FAILED"],
    ["LOCAL_DISPATCH_FAILED", "FAILED"],
    ["PROVIDER_OUTCOME_UNKNOWN", "OUTCOME_UNKNOWN"],
  ] as const)("refunds once for %s", (errorCode, status) => {
    expect(
      planLockedFinalizer(runningReserved, { kind: "FAILURE", errorCode }),
    ).toEqual({
      status,
      creditStatus: "REFUNDED",
      creditDelta: 1,
      responseId: null,
      errorCode,
    });
  });

  it("keeps subscription invocations NOT_REQUIRED", () => {
    expect(
      planLockedFinalizer(
        {
          ...runningReserved,
          creditStatus: "NOT_REQUIRED",
          creditAmount: 0,
        },
        { kind: "FAILURE", errorCode: "PROVIDER_REJECTED" },
      ),
    ).toMatchObject({ creditStatus: "NOT_REQUIRED", creditDelta: 0 });
  });

  it("treats a terminal row after acquiring the RUNNING lock as invariant failure", () => {
    expect(() =>
      planLockedFinalizer(
        {
          ...runningReserved,
          status: "FAILED",
          creditStatus: "REFUNDED",
        },
        { kind: "FAILURE", errorCode: "PROVIDER_REJECTED" },
      ),
    ).toThrow(FinalizerInvariantError);
  });
});

describe("resolveInitialFinalizerLockMiss", () => {
  it("returns the stored terminal even when the local Provider call succeeded", () => {
    expect(
      resolveInitialFinalizerLockMiss({
        storedStatus: "OUTCOME_UNKNOWN",
        storedResponseId: null,
        localOutcome: { kind: "SUCCESS", responseId: "local-response" },
      }),
    ).toEqual({
      status: "OUTCOME_UNKNOWN",
      responseId: null,
    });
  });

  it("rejects missing or still-running rows as invariant failures", () => {
    expect(() =>
      resolveInitialFinalizerLockMiss({
        storedStatus: "RUNNING",
        storedResponseId: null,
        localOutcome: {
          kind: "FAILURE",
          errorCode: "PROVIDER_OUTCOME_UNKNOWN",
        },
      }),
    ).toThrow(FinalizerInvariantError);
  });

  it("rejects a different persisted response for the same success finalizer", () => {
    expect(() =>
      resolveInitialFinalizerLockMiss({
        storedStatus: "SUCCEEDED",
        storedResponseId: "response-from-another-finalizer",
        localOutcome: { kind: "SUCCESS", responseId: "expected-response" },
      }),
    ).toThrow(FinalizerInvariantError);
  });
});
