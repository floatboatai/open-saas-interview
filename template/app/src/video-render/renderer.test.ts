import { describe, expect, it } from "vitest";
import { injectRenderCsp } from "./renderer";

describe("injectRenderCsp", () => {
  it("injects a restrictive CSP into an existing head", () => {
    const output = injectRenderCsp(
      "<html><head><title>x</title></head><body></body></html>",
    );

    expect(output).toContain("Content-Security-Policy");
    expect(output).toContain("connect-src 'none'");
    expect(output.indexOf("Content-Security-Policy")).toBeLessThan(
      output.indexOf("<title>"),
    );
  });
});
