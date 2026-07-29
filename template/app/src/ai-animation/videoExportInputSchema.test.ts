import { describe, expect, it } from "vitest";
import { EXPORT_FORMATS } from "./videoExportFormat";
import { requestVideoExportInputSchema } from "./videoExportInputSchema";

/**
 * The request schema for `requestVideoExport` (C-57).
 *
 * This is the whole of the boundary between an untrusted request body and the
 * action, so what is asserted here is what the action is allowed to assume: two
 * fields, both present, `format` drawn from the canonical set and nothing else
 * carried through. The accepted formats are never listed here — they are read
 * off `EXPORT_FORMATS`, so a format added to the canonical set is covered by
 * this suite the moment it exists.
 *
 * Mutation check: `prompt/output/round2-unit-mutation-proof.sh`.
 */

const VALID = { animationId: "animation-1", format: EXPORT_FORMATS.webm };

describe("requestVideoExportInputSchema", () => {
  for (const format of Object.values(EXPORT_FORMATS)) {
    it(`accepts a request for ${format}`, () => {
      const parsed = requestVideoExportInputSchema.safeParse({
        animationId: "animation-1",
        format,
      });
      expect(parsed.success).toBe(true);
      expect(parsed.success && parsed.data).toEqual({
        animationId: "animation-1",
        format,
      });
    });
  }

  it("drops fields the action did not ask for", () => {
    // The action reads its arguments off the parsed object, so an unknown key
    // surviving the parse would be a field the caller controls and nothing
    // validates. zod strips by default — this pins that default down.
    const parsed = requestVideoExportInputSchema.safeParse({
      ...VALID,
      userId: "someone-else",
      status: "succeeded",
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success && Object.keys(parsed.data).sort()).toEqual([
      "animationId",
      "format",
    ]);
  });

  const REJECTED: readonly { name: string; input: unknown }[] = [
    { name: "no arguments at all", input: undefined },
    { name: "a null body", input: null },
    { name: "a string body", input: "animation-1" },
    { name: "an array body", input: [VALID] },
    { name: "a missing animationId", input: { format: EXPORT_FORMATS.webm } },
    { name: "a missing format", input: { animationId: "animation-1" } },
    { name: "an empty animationId", input: { ...VALID, animationId: "" } },
    { name: "a null animationId", input: { ...VALID, animationId: null } },
    {
      name: "a numeric animationId",
      input: { ...VALID, animationId: 1 },
    },
    {
      name: "an object animationId",
      input: { ...VALID, animationId: { contains: "" } },
    },
    { name: "an unknown format", input: { ...VALID, format: "gif" } },
    { name: "a format in the wrong case", input: { ...VALID, format: "WEBM" } },
    { name: "a padded format", input: { ...VALID, format: " webm" } },
    { name: "a null format", input: { ...VALID, format: null } },
    { name: "a numeric format", input: { ...VALID, format: 0 } },
    // A guard written as `value in EXPORT_FORMATS` would accept these, because
    // `in` walks the prototype chain (the same defect W-31 recorded elsewhere).
    {
      name: "a format named after Object.prototype",
      input: { ...VALID, format: "toString" },
    },
    {
      name: "a format named after a key of the table",
      input: { ...VALID, format: "constructor" },
    },
  ];

  for (const { name, input } of REJECTED) {
    it(`rejects ${name}`, () => {
      expect(requestVideoExportInputSchema.safeParse(input).success).toBe(
        false,
      );
    });
  }

  it("names the offending field, so the 400 says which argument was wrong", () => {
    const parsed = requestVideoExportInputSchema.safeParse({
      ...VALID,
      format: "gif",
    });
    expect(parsed.success).toBe(false);
    expect(!parsed.success && parsed.error.issues.map((i) => i.path)).toEqual([
      ["format"],
    ]);
  });
});
