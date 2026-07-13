import { describe, expect, it } from "vitest";
import { decryptText, encryptText, hashText } from "./crypto";

const KEY = Buffer.alloc(32, 7).toString("base64");

describe("Agent Runtime encryption", () => {
  it("round trips authenticated sensitive content", () => {
    const encrypted = encryptText("private prompt", KEY, 1, "run:1:prompt");
    expect(decryptText(encrypted, KEY, "run:1:prompt")).toBe("private prompt");
    expect(encrypted.ciphertext).not.toContain("private prompt");
  });

  it("rejects modified additional authenticated data", () => {
    const encrypted = encryptText("private prompt", KEY, 1, "run:1:prompt");
    expect(() => decryptText(encrypted, KEY, "run:2:prompt")).toThrow();
  });

  it("binds a revision snapshot to its child run", () => {
    const snapshot = JSON.stringify({ html: "<main></main>", css: "" });
    const encrypted = encryptText(
      snapshot,
      KEY,
      1,
      "run:child-1:revision-base",
    );
    expect(decryptText(encrypted, KEY, "run:child-1:revision-base")).toBe(
      snapshot,
    );
    expect(() =>
      decryptText(encrypted, KEY, "run:child-2:revision-base"),
    ).toThrow();
    expect(hashText(snapshot)).toHaveLength(64);
  });

  it("creates stable SHA-256 fingerprints", () => {
    expect(hashText("same")).toBe(hashText("same"));
    expect(hashText("same")).not.toBe(hashText("different"));
  });
});
