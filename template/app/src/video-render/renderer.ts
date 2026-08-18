import { chromium, type Browser, type BrowserContext } from "playwright";

const PAGE_LOAD_TIMEOUT_MS = 10_000;
const RENDER_SETTLE_MS = 150;
const HARD_TIMEOUT_PADDING_MS = 12_000;

const RENDER_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export async function captureHtmlAnimationToWebm({
  html,
  outputPath,
  width,
  height,
  durationSeconds,
}: {
  html: string;
  outputPath: string;
  width: number;
  height: number;
  durationSeconds: number;
}) {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;

  try {
    browser = await chromium.launch({
      headless: true,
      // The input HTML is untrusted. Do not disable Chromium's process sandbox.
      chromiumSandbox: true,
    });

    context = await browser.newContext({
      viewport: { width, height },
      acceptDownloads: false,
      serviceWorkers: "block",
    });

    // Defense in depth: the injected CSP blocks connections and embeds, while
    // Playwright also forces the context offline and aborts routed requests.
    await context.route("**/*", async (route) => {
      const protocol = new URL(route.request().url()).protocol;
      if (["data:", "blob:", "about:"].includes(protocol)) {
        await route.continue();
        return;
      }
      await route.abort("blockedbyclient");
    });
    await context.setOffline(true);

    const page = await context.newPage();
    page.on("popup", (popup) => {
      void popup.close();
    });
    page.setDefaultTimeout(PAGE_LOAD_TIMEOUT_MS);
    page.setDefaultNavigationTimeout(PAGE_LOAD_TIMEOUT_MS);
    page.on("dialog", (dialog) => {
      void dialog.dismiss();
    });

    await withHardTimeout(
      async () => {
        await page.setContent(injectRenderCsp(html), {
          waitUntil: "load",
          timeout: PAGE_LOAD_TIMEOUT_MS,
        });
        await page.waitForTimeout(RENDER_SETTLE_MS);

        await page.screencast.start({
          path: outputPath,
          size: { width, height },
        });

        try {
          await page.waitForTimeout(durationSeconds * 1000);
        } finally {
          await page.screencast.stop();
        }
      },
      durationSeconds * 1000 + HARD_TIMEOUT_PADDING_MS,
    );
  } finally {
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}

export function injectRenderCsp(html: string) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${RENDER_CSP}">`;
  const headTagIndex = html.search(/<head(?:\s[^>]*)?>/i);

  if (headTagIndex >= 0) {
    const headOpenEnd = html.indexOf(">", headTagIndex);
    return `${html.slice(0, headOpenEnd + 1)}${meta}${html.slice(headOpenEnd + 1)}`;
  }

  return html.replace(/<html(?:\s[^>]*)?>/i, (match) => `${match}<head>${meta}</head>`);
}

async function withHardTimeout(work: () => Promise<void>, timeoutMs: number) {
  let timeout: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error("HTML animation render exceeded its hard timeout.")),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
