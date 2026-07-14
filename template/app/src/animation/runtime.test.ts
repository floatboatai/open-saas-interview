import { describe, expect, it } from "vitest";
import { ANIMATION_CONTROL_CHANNEL, buildAnimationDocument } from "./runtime";

describe("animation preview document", () => {
  it("injects CSP, Anime.js, and the control channel before user scripts", () => {
    const html =
      "<html><head></head><body><script>window.generated=true</script></body></html>";
    const document = buildAnimationDocument({
      html,
      animeSource: "window.anime=function(){}",
    });
    expect(document).toContain("Content-Security-Policy");
    expect(document).toContain("connect-src 'none'");
    expect(document).toContain(ANIMATION_CONTROL_CHANNEL);
    expect(document.indexOf("window.anime")).toBeLessThan(
      document.indexOf("window.generated"),
    );
  });

  it("escapes closing script tags in injected dependencies", () => {
    const document = buildAnimationDocument({
      html: "<html><body></body></html>",
      animeSource: "/* </script> */",
    });
    expect(document).toContain("<\\/script>");
  });
});
