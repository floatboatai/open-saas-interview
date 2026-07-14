import { describe, expect, it } from "vitest";
import {
  AnimationHtmlValidationError,
  generateAnimationInputSchema,
  validateAnimationHtml,
} from "./validation";

const validHtml = `<!doctype html><html><head><style>
  @keyframes enter { from { opacity: 0 } to { opacity: 1 } }
  .title { animation: enter 1s ease 1 both }
</style></head><body><svg xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="50" r="40" /></svg><div class="title">Hello</div><script>document.querySelector('.title').animate([{transform:'scale(.8)'},{transform:'scale(1)'}],{duration:900,fill:'both'});</script></body></html>`;

describe("animation input validation", () => {
  it("accepts a valid 1–10 second request", () => {
    expect(
      generateAnimationInputSchema.safeParse({
        prompt: "Create a smooth product reveal",
        durationMs: 10000,
        idempotencyKey: "a8b66af6-c202-4b63-b286-09ee267b7157",
      }).success,
    ).toBe(true);
  });

  it.each([999, 10001])("rejects duration %i", (durationMs) => {
    expect(
      generateAnimationInputSchema.safeParse({
        prompt: "Create a smooth product reveal",
        durationMs,
        idempotencyKey: "a8b66af6-c202-4b63-b286-09ee267b7157",
      }).success,
    ).toBe(false);
  });
});

describe("animation HTML security", () => {
  it("accepts inline CSS, SVG, and Web Animations", () => {
    expect(validateAnimationHtml(validHtml)).toContain("<body>");
  });

  it.each([
    '<iframe src="https://example.com"></iframe>',
    '<script src="https://example.com/a.js"></script>',
    "<script>fetch('https://example.com')</script>",
    '<form action="/steal"></form>',
    '<img src="https://example.com/a.png">',
    '<div onclick="alert(1)"></div>',
  ])("rejects unsafe markup %s", (markup) => {
    expect(() =>
      validateAnimationHtml(`<html><body>${markup}</body></html>`),
    ).toThrow(AnimationHtmlValidationError);
  });

  it("rejects oversized output", () => {
    expect(() =>
      validateAnimationHtml(`<html><body>${"x".repeat(100)}</body></html>`, 64),
    ).toThrow(/exceeds/);
  });
});
