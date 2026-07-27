import { fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  generateHtmlAnimation,
  getHtmlAnimations,
} from "wasp/client/operations";
import { mockServer, renderInContext } from "wasp/client/test";
import type { HtmlAnimation } from "wasp/entities";
import { demoNavigationitems } from "../client/components/NavBar/constants";
import { Toaster } from "../client/components/ui/toaster";
import { userMenuItems } from "../user/constants";
import { AiAnimationPage } from "./AiAnimationPage";
import { PREVIEW_CSP } from "./previewDocument";

/**
 * Client-side behaviour of the AI animation page.
 *
 * `mockServer()` intercepts the *query* at the HTTP layer, which is the only
 * query mocking Wasp ships. Wasp has no action mock, so the action module is
 * replaced with a spy: the page's job here is to render what the action
 * returns and to react to how it fails, not to exercise the RPC transport.
 *
 * Mutation check (performed manually, round 1):
 *   - `sandbox="allow-scripts"` -> `sandbox="allow-scripts allow-same-origin"`
 *     -> the sandbox token-set row goes red.
 *   - dropping `sandbox` entirely -> the same row goes red.
 *   - `srcDoc={buildPreviewDocument(html)}` -> `srcDoc={html}` -> the
 *     "injects the CSP before any resource element" row goes red.
 *   - `statusCode === 402` -> `statusCode === 403` -> the out-of-credits row
 *     goes red.
 *   All restored afterwards.
 */

vi.mock("wasp/client/operations", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("wasp/client/operations")>();
  return { ...actual, generateHtmlAnimation: vi.fn() };
});

const { mockQuery } = mockServer();

const GENERATED_HTML =
  "<!DOCTYPE html><html><head><style>body{margin:0}</style></head>" +
  '<body><div id="stage">bouncing ball</div><script>const a = 1;</script></body></html>';

function animation(overrides: Partial<HtmlAnimation> = {}): HtmlAnimation {
  return {
    id: "animation-1",
    createdAt: new Date("2026-01-02T03:04:05.000Z"),
    userId: "user-1",
    prompt: "a bouncing ball",
    html: GENERATED_HTML,
    ...overrides,
  };
}

function renderPage() {
  return renderInContext(
    <>
      <AiAnimationPage />
      <Toaster />
    </>,
  );
}

function parseSrcDoc(iframe: HTMLIFrameElement): Document {
  return new DOMParser().parseFromString(iframe.srcdoc, "text/html");
}

/**
 * Read the sandbox tokens from the attribute rather than the `DOMTokenList`
 * reflection, so the assertion is about what is actually serialized into the
 * DOM and does not depend on the host's `DOMTokenList` implementation.
 */
function sandboxTokens(iframe: HTMLIFrameElement): string[] {
  const attribute = iframe.getAttribute("sandbox");
  if (attribute === null) {
    return [];
  }
  return attribute.split(/\s+/).filter((token) => token.length > 0);
}

/** The CSP meta must come before anything the document could load. */
function cspMetaPrecedesEveryResource(doc: Document): boolean {
  const all = Array.from(doc.querySelectorAll("*"));
  const metaIndex = all.findIndex(
    (el) =>
      el.tagName === "META" &&
      el.getAttribute("http-equiv") === "Content-Security-Policy",
  );
  if (metaIndex === -1) {
    return false;
  }
  const firstResource = all.findIndex((el) =>
    ["SCRIPT", "LINK", "IMG", "STYLE"].includes(el.tagName),
  );
  return firstResource === -1 || metaIndex < firstResource;
}

async function generate(
  result: ReturnType<typeof renderPage>,
  prompt = "a bouncing ball",
) {
  fireEvent.change(result.getByLabelText("Describe your animation"), {
    target: { value: prompt },
  });
  fireEvent.click(result.getByRole("button", { name: /generate animation/i }));
}

describe("AiAnimationPage preview isolation", () => {
  it("renders the generated document in a script-only sandboxed frame", async () => {
    vi.mocked(generateHtmlAnimation).mockResolvedValue(GENERATED_HTML);
    mockQuery(getHtmlAnimations, []);

    const result = renderPage();
    await generate(result);

    const iframe = await waitFor(() => {
      const found = result.container.querySelector("iframe");
      expect(found).not.toBeNull();
      return found as HTMLIFrameElement;
    });

    // Token-set equality, not substring matching: an extra token such as
    // `allow-same-origin` would hand the frame the host's origin.
    expect(sandboxTokens(iframe)).toEqual(["allow-scripts"]);
  });

  it("injects the CSP before any resource element in the previewed document", async () => {
    vi.mocked(generateHtmlAnimation).mockResolvedValue(GENERATED_HTML);
    mockQuery(getHtmlAnimations, []);

    const result = renderPage();
    await generate(result);

    const iframe = await waitFor(() => {
      const found = result.container.querySelector("iframe");
      expect(found).not.toBeNull();
      return found as HTMLIFrameElement;
    });

    const previewed = parseSrcDoc(iframe);
    expect(
      previewed.querySelectorAll('meta[http-equiv="Content-Security-Policy"]'),
    ).toHaveLength(1);
    expect(cspMetaPrecedesEveryResource(previewed)).toBe(true);
    expect(
      previewed
        .querySelector('meta[http-equiv="Content-Security-Policy"]')
        ?.getAttribute("content"),
    ).toBe(PREVIEW_CSP);
    expect(previewed.querySelector("#stage")?.textContent).toBe(
      "bouncing ball",
    );
  });

  it("does not render a preview before anything has been generated", () => {
    mockQuery(getHtmlAnimations, []);
    const result = renderPage();
    expect(result.container.querySelector("iframe")).toBeNull();
  });
});

describe("AiAnimationPage error handling", () => {
  it("points an out-of-credits user at the pricing page", async () => {
    vi.mocked(generateHtmlAnimation).mockRejectedValue(
      Object.assign(
        new Error("User has no subscription and is out of credits"),
        {
          statusCode: 402,
        },
      ),
    );
    mockQuery(getHtmlAnimations, []);

    const result = renderPage();
    await generate(result);

    const link = await result.findByRole("link", {
      name: /go to pricing page/i,
    });
    expect(link).toHaveAttribute("href", "/pricing");
    expect(result.container.querySelector("iframe")).toBeNull();
  });

  it("surfaces any other failure without pointing at pricing", async () => {
    vi.mocked(generateHtmlAnimation).mockRejectedValue(
      Object.assign(new Error("The model did not return an HTML document"), {
        statusCode: 500,
      }),
    );
    mockQuery(getHtmlAnimations, []);

    const result = renderPage();
    await generate(result);

    expect(
      await result.findByText("The model did not return an HTML document"),
    ).toBeInTheDocument();
    expect(
      result.queryByRole("link", { name: /go to pricing page/i }),
    ).toBeNull();
    expect(result.container.querySelector("iframe")).toBeNull();
  });
});

describe("AiAnimationPage history", () => {
  it("lists the user's saved animations", async () => {
    vi.mocked(generateHtmlAnimation).mockResolvedValue(GENERATED_HTML);
    mockQuery(getHtmlAnimations, [
      animation({ id: "a", prompt: "a bouncing ball" }),
      animation({ id: "b", prompt: "a spinning cube" }),
    ]);

    const result = renderPage();

    expect(await result.findByText("a bouncing ball")).toBeInTheDocument();
    expect(result.getByText("a spinning cube")).toBeInTheDocument();
  });

  it("replays a saved animation through the same isolated preview", async () => {
    vi.mocked(generateHtmlAnimation).mockResolvedValue("<html>other</html>");
    mockQuery(getHtmlAnimations, [
      animation({ id: "a", prompt: "a bouncing ball" }),
    ]);

    const result = renderPage();
    const replay = await result.findByRole("button", { name: /replay/i });
    fireEvent.click(replay);

    const iframe = await waitFor(() => {
      const found = result.container.querySelector("iframe");
      expect(found).not.toBeNull();
      return found as HTMLIFrameElement;
    });

    expect(sandboxTokens(iframe)).toEqual(["allow-scripts"]);
    const previewed = parseSrcDoc(iframe);
    expect(cspMetaPrecedesEveryResource(previewed)).toBe(true);
    expect(previewed.querySelector("#stage")?.textContent).toBe(
      "bouncing ball",
    );
  });

  it("tells a user with no history that there is nothing yet", async () => {
    mockQuery(getHtmlAnimations, []);
    const result = renderPage();
    expect(
      await result.findByText("You have not generated any animations yet."),
    ).toBeInTheDocument();
  });
});

describe("AiAnimationPage navigation wiring", () => {
  it("is reachable from the demo navigation", () => {
    expect(
      demoNavigationitems.some((item) => item.to === "/ai-animation"),
    ).toBe(true);
  });

  it("is reachable from the authenticated user menu", () => {
    const entry = userMenuItems.find((item) => item.to === "/ai-animation");
    expect(entry).toBeDefined();
    expect(entry?.isAuthRequired).toBe(true);
    expect(entry?.isAdminOnly).toBe(false);
  });
});
