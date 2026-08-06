import { chromium, type FullConfig } from "@playwright/test";

const STARTUP_TIMEOUT_MS = 300_000;

export default async function aiPlaywrightGlobalSetup(config: FullConfig) {
  const baseUrl = String(
    config.projects[0]?.use.baseURL ?? "http://127.0.0.1:3000",
  );
  const readinessUrl =
    process.env.AI_E2E_READINESS_URL ??
    "http://127.0.0.1:3001/internal/ai-readiness";

  await waitForReadiness(readinessUrl);

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(new URL("/signup", baseUrl).toString(), {
      waitUntil: "domcontentloaded",
      timeout: STARTUP_TIMEOUT_MS,
    });
    await page.locator('input[name="email"]').waitFor({
      state: "visible",
      timeout: STARTUP_TIMEOUT_MS,
    });
  } finally {
    await browser.close();
  }
}

async function waitForReadiness(url: string) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { cache: "no-store" });
      const body = (await response.json()) as { ready?: boolean };
      if (response.ok && body.ready === true) return;
      lastError = new Error(`readiness returned HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`AI E2E readiness timeout: ${String(lastError)}`);
}
