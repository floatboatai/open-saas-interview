import { MAX_COMBINED_CODE_BYTES, type GeneratedArtifact } from "./contract";

const forbiddenBodyTags =
  /<\s*(script|iframe|frame|object|embed|link|meta|base|form)\b/i;
const forbiddenJavascriptApis =
  /\b(fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|sendBeacon)\s*\(/i;
const externalJavascriptResource = /https?:\/\//i;

export class UnsafeAnimationArtifactError extends Error {
  constructor(reason: string) {
    super(`Unsafe animation artifact: ${reason}`);
    this.name = "UnsafeAnimationArtifactError";
  }
}

export function validateGeneratedArtifactForDocument(
  artifact: GeneratedArtifact,
): void {
  if (forbiddenBodyTags.test(artifact.bodyHtml)) {
    throw new UnsafeAnimationArtifactError(
      "body HTML contains a forbidden element",
    );
  }
  if (externalJavascriptResource.test(artifact.bodyHtml)) {
    throw new UnsafeAnimationArtifactError(
      "body HTML references an external URL",
    );
  }
  if (/@import/i.test(artifact.css) || containsExternalCssUrl(artifact.css)) {
    throw new UnsafeAnimationArtifactError("CSS contains an external resource");
  }
  if (
    forbiddenJavascriptApis.test(artifact.javascript) ||
    externalJavascriptResource.test(artifact.javascript) ||
    /<\s*\/?\s*script/i.test(artifact.javascript)
  ) {
    throw new UnsafeAnimationArtifactError(
      "JavaScript uses a forbidden API or element",
    );
  }

  const combinedBytes = new TextEncoder().encode(
    `${artifact.bodyHtml}${artifact.css}${artifact.javascript}`,
  ).length;
  if (combinedBytes > MAX_COMBINED_CODE_BYTES) {
    throw new UnsafeAnimationArtifactError(
      `combined code exceeds ${MAX_COMBINED_CODE_BYTES} bytes`,
    );
  }
}

export function createAnimationNonce(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export function buildSafeAnimationDocument(
  artifact: GeneratedArtifact,
  options: {
    width: number;
    height: number;
    durationSeconds: number;
    nonce?: string;
  },
): string {
  validateGeneratedArtifactForDocument(artifact);

  const nonce = options.nonce ?? createAnimationNonce();
  if (!/^[0-9a-f]{32}$/i.test(nonce)) {
    throw new Error("Invalid animation script nonce");
  }

  const csp = [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `script-src 'nonce-${nonce}'`,
    "img-src data: blob:",
    "font-src data:",
    "connect-src 'none'",
    "media-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}">
<title>${escapeHtml(artifact.title)}</title>
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
html,body{width:100%;height:100%;background:#fff}
body{display:flex;align-items:center;justify-content:center;overflow:hidden}
.animation-viewport{--animation-width:${options.width}px;--animation-height:${
    options.height
  }px;--animation-duration:${
    options.durationSeconds
  }s;position:relative;width:100vw;height:100vh;display:grid;place-items:center;overflow:hidden;background:#fff;isolation:isolate}
.animation-artifact{position:absolute;left:0;top:0;width:var(--animation-width);height:var(--animation-height);transform-origin:0 0}
.animation-viewport *{box-sizing:border-box}
.animation-viewport [hidden]{display:none!important}
${artifact.css}
</style>
</head>
<body>
<main class="animation-viewport" role="img" aria-label="${escapeHtml(
    artifact.title,
  )}">
<div class="animation-artifact animation-stage">
${artifact.bodyHtml}
</div>
</main>
<script nonce="${escapeHtml(nonce)}">
(function () {
  var viewport = document.querySelector(".animation-viewport");
  var artifact = document.querySelector(".animation-artifact");
  if (!viewport || !artifact) return;

  function fitArtifact() {
    var scale = Math.min(
      viewport.clientWidth / ${options.width},
      viewport.clientHeight / ${options.height},
    );
    artifact.style.transform = "scale(" + scale + ")";
  }

  fitArtifact();
  window.addEventListener("resize", fitArtifact);
})();
${artifact.javascript}
</script>
</body>
</html>`;
}

function containsExternalCssUrl(css: string): boolean {
  return [...css.matchAll(/url\s*\(([^)]*)\)/gi)].some((match) => {
    const value = match[1]?.trim().replace(/^['"]|['"]$/g, "") ?? "";
    return !value.startsWith("data:") && !value.startsWith("blob:");
  });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
