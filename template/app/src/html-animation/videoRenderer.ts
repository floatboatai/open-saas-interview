import { mkdir, readFile, rename } from "node:fs/promises";
import path from "node:path";
import { sanitizeHtmlAnimation } from "./htmlSecurity";

const DEFAULT_RENDER_DURATION_MS = 5_000;
const VIEWPORT = { width: 960, height: 540 };

export function getAnimationRenderOutputDir() {
  return path.join(process.cwd(), ".wasp", "animation-renders");
}

export async function renderHtmlAnimationToWebm({
  htmlContent,
  outputFilePath,
  durationMs = DEFAULT_RENDER_DURATION_MS,
}: {
  htmlContent: string;
  outputFilePath: string;
  durationMs?: number;
}) {
  const sanitizedHtml = sanitizeHtmlAnimation(htmlContent);
  await mkdir(path.dirname(outputFilePath), { recursive: true });

  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    throw new Error(
      "Playwright is not installed. Run `npm install playwright` and `npx playwright install chromium` in template/app.",
    );
  }

  const tempVideoDir = path.join(path.dirname(outputFilePath), "tmp");
  await mkdir(tempVideoDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: VIEWPORT,
    recordVideo: {
      dir: tempVideoDir,
      size: VIEWPORT,
    },
  });

  try {
    const page = await context.newPage();
    await page.setContent(sanitizedHtml, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(durationMs);
  } finally {
    await context.close();
    await browser.close();
  }

  const tempFiles = await import("node:fs/promises").then((fs) =>
    fs.readdir(tempVideoDir),
  );
  const webmFile = tempFiles.find((fileName) => fileName.endsWith(".webm"));

  if (!webmFile) {
    throw new Error("Playwright did not produce a WebM recording.");
  }

  await rename(path.join(tempVideoDir, webmFile), outputFilePath);
}

export async function readRenderOutputAsDataUrl(outputFilePath: string) {
  const fileBuffer = await readFile(outputFilePath);
  return `data:video/webm;base64,${fileBuffer.toString("base64")}`;
}
