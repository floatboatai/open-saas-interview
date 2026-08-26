import { describe, expect, it } from "vitest";
import { fingerprintRequest, stableStringify } from "./fingerprint";

describe("stableStringify", () => {
  it("orders object keys so equivalent objects serialise identically", () => {
    expect(stableStringify({ a: 1, b: 2 })).toBe(
      stableStringify({ b: 2, a: 1 }),
    );
  });

  it("sorts keys at every depth", () => {
    expect(stableStringify({ outer: { a: 1, b: 2 } })).toBe(
      stableStringify({ outer: { b: 2, a: 1 } }),
    );
  });

  it("preserves array order, which is meaningful", () => {
    expect(stableStringify([1, 2])).not.toBe(stableStringify([2, 1]));
  });

  it("treats an omitted optional field the same as an undefined one", () => {
    expect(stableStringify({ hours: 8 })).toBe(
      stableStringify({ hours: 8, note: undefined }),
    );
  });

  it("distinguishes null from undefined-as-absent at the top level", () => {
    expect(stableStringify({ note: null })).not.toBe(
      stableStringify({ note: undefined }),
    );
  });

  it("handles primitives and empty containers", () => {
    expect(stableStringify(null)).toBe("null");
    expect(stableStringify(undefined)).toBe("null");
    expect(stableStringify(42)).toBe("42");
    expect(stableStringify("x")).toBe('"x"');
    expect(stableStringify({})).toBe("{}");
    expect(stableStringify([])).toBe("[]");
  });

  it("does not confuse a number with its string form", () => {
    expect(stableStringify({ hours: 8 })).not.toBe(
      stableStringify({ hours: "8" }),
    );
  });
});

describe("fingerprintRequest", () => {
  it("is stable for equivalent arguments", () => {
    expect(fingerprintRequest("op", { a: 1, b: 2 })).toBe(
      fingerprintRequest("op", { b: 2, a: 1 }),
    );
  });

  it("changes when the arguments change", () => {
    expect(fingerprintRequest("op", { hours: 8 })).not.toBe(
      fingerprintRequest("op", { hours: 9 }),
    );
  });

  it("separates operations that happen to share arguments", () => {
    // Otherwise a cheap operation's cached result could be replayed for an
    // expensive one taking the same shape of input.
    expect(fingerprintRequest("opA", { hours: 8 })).not.toBe(
      fingerprintRequest("opB", { hours: 8 }),
    );
  });

  it("cannot be spoofed by moving text across the operation boundary", () => {
    // The delimiter must make ("a", "b") and ("a b", "") distinguishable.
    expect(fingerprintRequest("a", "b")).not.toBe(
      fingerprintRequest("a b", ""),
    );
  });

  it("produces a fixed-width hex digest", () => {
    const fingerprint = fingerprintRequest("op", { hours: 8 });
    expect(fingerprint).toHaveLength(32);
    expect(fingerprint).toMatch(/^[0-9a-f]{32}$/);
  });
});
