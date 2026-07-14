import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import * as z from "zod";
import { buildAnimationSystemPrompt } from "./systemPrompt";
import { generatedAnimationSchema } from "./validation";

export type AnimationGenerationRequest = {
  prompt: string;
  durationMs: number;
  width: number;
  height: number;
};

export type AnimationGenerationResult = {
  title: string;
  html: string;
};

export interface AnimationModelProvider {
  readonly name: string;
  readonly model: string;
  assertPromptAllowed(prompt: string): Promise<void>;
  generate(
    request: AnimationGenerationRequest,
  ): Promise<AnimationGenerationResult>;
}

export class AnimationPromptRejectedError extends Error {
  constructor() {
    super("The prompt was rejected by the content safety policy");
    this.name = "AnimationPromptRejectedError";
  }
}

export class AnimationProviderConfigurationError extends Error {
  constructor(provider: "OpenAI" | "Alibaba Cloud Model Studio") {
    super(
      `AI animation generation is not configured. Set valid ${provider} credentials on the server.`,
    );
    this.name = "AnimationProviderConfigurationError";
  }
}

const promptSafetySchema = z.object({
  allowed: z.boolean(),
});

export class AliyunAnimationProvider implements AnimationModelProvider {
  readonly name = "aliyun";
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    baseURL: string,
    readonly model: string,
  ) {
    this.client = new OpenAI({
      apiKey,
      baseURL: baseURL.replace(/\/$/, ""),
      timeout: 90_000,
      maxRetries: 1,
    });
  }

  async assertPromptAllowed(prompt: string): Promise<void> {
    const response = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: "system",
          content:
            'You are a content safety classifier. Return JSON only as {"allowed":boolean}. Reject requests involving sexual content, graphic violence, hateful content, illegal instructions, privacy abuse, malware, or fraud.',
        },
        { role: "user", content: prompt },
      ],
      response_format: { type: "json_object" },
      max_completion_tokens: 64,
      temperature: 0,
    });
    const content = response.choices[0]?.message.content;
    if (!content) throw new Error("The safety classifier returned no result");
    const result = promptSafetySchema.parse(JSON.parse(content));
    if (!result.allowed) throw new AnimationPromptRejectedError();
  }

  async generate(
    request: AnimationGenerationRequest,
  ): Promise<AnimationGenerationResult> {
    const response = await this.client.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: "system",
          content: `${buildAnimationSystemPrompt(
            request,
          )}\nReturn one JSON object with exactly two string fields: title and html.`,
        },
        { role: "user", content: request.prompt },
      ],
      response_format: { type: "json_object" },
      max_completion_tokens: 16_000,
      temperature: 0.6,
    });
    const content = response.choices[0]?.message.content;
    if (!content) {
      throw new Error("The model did not return an animation");
    }
    return generatedAnimationSchema.parse(JSON.parse(content));
  }
}

export class OpenAIAnimationProvider implements AnimationModelProvider {
  readonly name = "openai";
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    readonly model: string,
  ) {
    this.client = new OpenAI({
      apiKey,
      timeout: 90_000,
      maxRetries: 1,
    });
  }

  async assertPromptAllowed(prompt: string): Promise<void> {
    const moderation = await this.client.moderations.create({
      model: "omni-moderation-latest",
      input: prompt,
    });
    if (moderation.results[0]?.flagged) {
      throw new AnimationPromptRejectedError();
    }
  }

  async generate(
    request: AnimationGenerationRequest,
  ): Promise<AnimationGenerationResult> {
    const response = await this.client.responses.parse({
      model: this.model,
      input: [
        {
          role: "system",
          content: buildAnimationSystemPrompt(request),
        },
        {
          role: "user",
          content: request.prompt,
        },
      ],
      text: {
        format: zodTextFormat(generatedAnimationSchema, "html_animation"),
      },
    });

    if (!response.output_parsed) {
      throw new Error("The model did not return a structured animation");
    }
    return response.output_parsed;
  }
}

export class MockAnimationProvider implements AnimationModelProvider {
  readonly name = "mock";
  readonly model = "deterministic-test-animation";

  async assertPromptAllowed(): Promise<void> {}

  async generate(
    request: AnimationGenerationRequest,
  ): Promise<AnimationGenerationResult> {
    return {
      title: "Test motion study",
      html: `<!doctype html><html><head><style>
        html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#08111f;color:white}
        body{display:grid;place-items:center;font-family:system-ui}
        .orb{width:320px;height:320px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff,#7c3aed 18%,#0ea5e9 55%,#08111f);box-shadow:0 0 100px #0ea5e988;animation:float ${request.durationMs}ms ease-in-out 1 both}
        h1{position:absolute;font-size:84px;letter-spacing:-.04em;animation:reveal ${request.durationMs}ms ease-out 1 both}
        @keyframes float{0%{transform:translateY(140px) scale(.3);opacity:0}45%{transform:translateY(-45px) scale(1);opacity:1}100%{transform:translateY(0) scale(.9);opacity:.85}}
        @keyframes reveal{0%,45%{transform:translateY(60px);opacity:0}70%,100%{transform:translateY(0);opacity:1}}
      </style></head><body><div class="orb"></div><h1>Motion, made clear.</h1></body></html>`,
    };
  }
}

export function createAnimationProvider({
  provider,
  apiKey,
  model,
  baseUrl,
  mock = false,
}: {
  provider: string;
  apiKey: string;
  model: string;
  baseUrl?: string;
  mock?: boolean;
}): AnimationModelProvider {
  if (mock) return new MockAnimationProvider();
  if (provider !== "openai" && provider !== "aliyun") {
    throw new Error(`Unsupported animation AI provider: ${provider}`);
  }
  if (!apiKey.trim().startsWith("sk-") || apiKey.trim().length < 20) {
    throw new AnimationProviderConfigurationError(
      provider === "aliyun" ? "Alibaba Cloud Model Studio" : "OpenAI",
    );
  }
  if (provider === "aliyun") {
    if (!baseUrl) {
      throw new AnimationProviderConfigurationError(
        "Alibaba Cloud Model Studio",
      );
    }
    return new AliyunAnimationProvider(apiKey, baseUrl, model);
  }
  return new OpenAIAnimationProvider(apiKey, model);
}
