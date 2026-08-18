import OpenAI from "openai";
import { env } from "wasp/server";
import {
  generatedArtifactSchema,
  type GenerationRequest,
  type GenerationResult,
} from "./contract";

type ModelConfig =
  | { mode: "mock" }
  | {
      mode: "real";
      provider: "openai-compatible";
      baseURL: string;
      apiKey: string;
      model: string;
      timeoutMs: number;
      maxRetries: number;
    };

export async function generateAnimationArtifact(
  request: GenerationRequest,
): Promise<GenerationResult> {
  const config = getModelConfig();

  if (config.mode === "mock") {
    return createMockArtifact(request);
  }

  const client = new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseURL,
    timeout: config.timeoutMs,
    maxRetries: config.maxRetries,
  });

  const completion = await client.chat.completions.create({
    model: config.model,
    temperature: 0.4,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "You generate complete, self-contained HTML marketing animation documents. Return only a JSON object matching the requested schema. Never include external resources, network requests, imports, iframes, forms, or uploadable content.",
      },
      {
        role: "user",
        content: createRealModelPrompt(request),
      },
    ],
  });

  const content = completion.choices[0]?.message?.content;
  if (!content) {
    throw new Error("Model returned an empty response");
  }

  const artifact = generatedArtifactSchema.parse(parseModelJson(content));
  return {
    ...artifact,
    provider: config.provider,
    model: config.model,
    usage: {
      promptTokens: completion.usage?.prompt_tokens ?? null,
      completionTokens: completion.usage?.completion_tokens ?? null,
    },
  };
}

function getModelConfig(): ModelConfig {
  if (env.ANIMATION_MODEL_MODE === "real") {
    return {
      mode: "real",
      provider: "openai-compatible",
      baseURL: requiredEnvValue("ANIMATION_MODEL_BASE_URL"),
      apiKey: requiredEnvValue("ANIMATION_MODEL_API_KEY"),
      model: requiredEnvValue("ANIMATION_MODEL_NAME"),
      timeoutMs: env.ANIMATION_MODEL_TIMEOUT_MS,
      maxRetries: env.ANIMATION_MODEL_MAX_RETRIES,
    };
  }

  return { mode: "mock" };
}

function requiredEnvValue(key: keyof typeof env): string {
  const value = env[key];
  if (typeof value !== "string" || !value) {
    throw new Error(`${key} is required`);
  }
  return value;
}

function createRealModelPrompt(request: GenerationRequest): string {
  return JSON.stringify(
    {
      task: "Create a fixed-canvas, self-contained marketing motion scene.",
      userPrompt: request.prompt,
      marketingUse: request.category,
      canvas: {
        aspectRatio: request.aspectRatio,
        width: request.width,
        height: request.height,
        durationSeconds: request.durationSeconds,
        loop: request.loop,
      },
      responseSchema: {
        optimizedPrompt: "string, 20-4000 characters",
        title: "string, 2-90 characters",
        summary: "string, 10-320 characters",
        motionBrief: {
          goal: "string",
          audience: "string",
          visualMetaphor: "string",
          sceneTimeline: ["string, 3-6 items"],
          colorPalette: ["#RRGGBB, 2-6 items"],
          typographyNotes: "string",
        },
        documentHtml:
          "complete HTML document string: doctype, html, head with UTF-8 meta and inline style, body, and optional inline script; no external resources or event-handler attributes",
        accessibilityNotes: "string, 10-600 characters",
      },
    },
    null,
    2,
  );
}

function parseModelJson(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error("Model response did not contain JSON");
    }
    return JSON.parse(match[0]);
  }
}

function createMockArtifact(request: GenerationRequest): GenerationResult {
  const title = createMockTitle(request.prompt);
  const palette = ["#172554", "#0ea5e9", "#f97316", "#f8fafc"];
  const safeTitle = escapeMockHtml(title);
  const safePrompt = escapeMockHtml(request.prompt.slice(0, 120));

  return {
    optimizedPrompt: [
      `Create a ${request.durationSeconds}-second ${request.aspectRatio} marketing animation for: ${request.prompt.trim()}.`,
      "Lead with one concrete outcome, use two supporting proof points, end with a direct call to action, and keep every element readable at full screen.",
    ].join(" "),
    title,
    summary: `A fixed-canvas motion concept for ${request.prompt.trim()} with a clear value claim, proof rhythm, and call to action.`,
    motionBrief: {
      goal: "Communicate the product outcome in one uninterrupted motion sequence.",
      audience: "Growth and product teams evaluating a practical AI workflow.",
      visualMetaphor:
        "A message moves through structured layers and becomes a measurable result.",
      sceneTimeline: [
        "0s: Establish the product category with a calm typographic opening.",
        "25%: Reveal the primary workflow as three aligned motion panels.",
        "55%: Highlight measurable impact with an animated progress rail.",
        "85%: Close on the call to action while the layout settles.",
      ],
      colorPalette: palette,
      typographyNotes:
        "Use a tight display hierarchy with high contrast and no decorative fonts.",
    },
    documentHtml: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${safeTitle}</title>
<style>
:root{--animation-duration:${request.durationSeconds}s}
html,body{width:100%;height:100%;margin:0}
.mock-scene{position:relative;display:grid;grid-template-rows:1fr auto;gap:28px;width:100%;height:100%;padding:8%;overflow:hidden;background:linear-gradient(135deg,#f8fafc,#e2e8f0);color:#172554}
.mock-copy{max-width:72%;animation:mock-copy-in .8s cubic-bezier(.2,.8,.2,1) both}
.mock-eyebrow{margin:0 0 14px;font:600 clamp(14px,2vw,22px)/1.2 system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#0ea5e9}
.mock-copy h1{margin:0;font:800 clamp(32px,6vw,84px)/1.03 system-ui,sans-serif;letter-spacing:-.03em}
.mock-subline{margin:18px 0 0;font:500 clamp(16px,2.2vw,28px)/1.35 system-ui,sans-serif;color:#475569}
.mock-panels{display:grid;grid-template-columns:repeat(3,1fr);gap:1.5vw}
.mock-panels span{height:6vh;border-radius:1vh;background:#fff;border:1px solid #cbd5e1;box-shadow:0 12px 36px rgba(15,23,42,.08);transform:translateY(3vh);opacity:0;animation:mock-panel-in .7s cubic-bezier(.2,.8,.2,1) forwards}
.mock-panels span:nth-child(2){animation-delay:calc(var(--animation-duration) * .25)}
.mock-panels span:nth-child(3){animation-delay:calc(var(--animation-duration) * .42)}
.mock-rail{position:relative;height:.8vh;border-radius:99vh;background:#cbd5e1;overflow:hidden}
.mock-rail i{display:block;width:100%;height:100%;border-radius:inherit;background:linear-gradient(90deg,#0ea5e9,#f97316);transform-origin:left center;animation:mock-rail var(--animation-duration) linear both}
@keyframes mock-copy-in{from{opacity:0;transform:translateY(8%)}to{opacity:1;transform:none}}
@keyframes mock-panel-in{to{opacity:1;transform:none}}
@keyframes mock-rail{from{transform:scaleX(0)}to{transform:scaleX(1)}}
</style>
</head>
<body>
<section class="mock-scene" data-testid="mock-animation-scene">
  <div class="mock-copy">
    <p class="mock-eyebrow">AI Motion Studio</p>
    <h1>${safeTitle}</h1>
    <p class="mock-subline">${safePrompt}</p>
  </div>
  <div class="mock-panels" aria-hidden="true">
    <span></span><span></span><span></span>
  </div>
  <div class="mock-rail" aria-hidden="true"><i></i></div>
</section>
<script>
(function () {
  var scene = document.querySelector(".mock-scene");
  if (!scene || !window.matchMedia) return;
  var reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  function syncReducedMotion() {
    scene.classList.toggle("mock-reduced", reducedMotion.matches);
  }
  reducedMotion.addEventListener("change", syncReducedMotion);
  syncReducedMotion();
})();
</script>
</body>
</html>`,
    accessibilityNotes:
      "The scene uses a single image role, high-contrast text, and honors prefers-reduced-motion.",
    provider: "mock",
    model: "deterministic-animation-fixture",
    usage: { promptTokens: 0, completionTokens: 0 },
  };
}

function createMockTitle(prompt: string): string {
  const words = prompt.trim().split(/\s+/).slice(0, 7).join(" ");
  const suffix = "workflow";
  return words.length >= 4 ? words : `${words || "Marketing"} ${suffix}`;
}

function escapeMockHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
