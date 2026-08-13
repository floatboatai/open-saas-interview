import type { PrismaPromise } from "@prisma/client";
import OpenAI from "openai";
import type { HtmlAnimation, User } from "wasp/entities";
import { env, HttpError, prisma } from "wasp/server";
import type {
  DeleteHtmlAnimation,
  GenerateHtmlAnimation,
  GetHtmlAnimations,
} from "wasp/server/operations";
import * as z from "zod";
import { isUserSubscribed } from "../payment/subscription";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { htmlAnimationOutputSchema, type HtmlAnimationOutput } from "./schema";
import {
  generateHtmlAnimationInputSchema,
  validateGeneratedHtml,
} from "./validation";

// gpt-4o-mini is the default model; override it with OPENAI_MODEL (e.g. a
// DashScope or DeepSeek model) when OPENAI_BASE_URL points at another provider.
const DEFAULT_MODEL = "gpt-4o-mini";

const openAi = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  // Point the SDK at an OpenAI-compatible provider (DashScope, DeepSeek, ...).
  // When OPENAI_BASE_URL is unset, the SDK defaults to https://api.openai.com.
  baseURL: env.OPENAI_BASE_URL || undefined,
});

type GenerateHtmlAnimationInput = z.infer<
  typeof generateHtmlAnimationInputSchema
>;

export const generateHtmlAnimation: GenerateHtmlAnimation<
  GenerateHtmlAnimationInput,
  HtmlAnimation
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { prompt } = ensureArgsSchemaOrThrowHttpError(
    generateHtmlAnimationInputSchema,
    rawArgs,
  );

  const generated = await generateHtmlAnimationWithGpt(prompt);
  if (generated === null) {
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  // Defense in depth: even though the model is told to inline everything, reject
  // anything that loads external resources before persisting it.
  const validation = validateGeneratedHtml(generated.html);
  if (!validation.ok) {
    console.error("Rejected generated HTML:", validation.reason);
    throw new HttpError(
      500,
      `Generated HTML failed validation: ${validation.reason}`,
    );
  }

  const transactions: PrismaPromise<HtmlAnimation | User>[] = [
    context.entities.HtmlAnimation.create({
      data: {
        user: { connect: { id: context.user.id } },
        prompt,
        title: generated.title,
        html: generated.html,
      },
    }),
  ];

  // Same credit accounting as the demo AI app: subscribers don't spend credits,
  // free users spend one credit per generation and are blocked at zero.
  if (!isUserSubscribed(context.user)) {
    if (context.user.credits > 0) {
      transactions.push(
        context.entities.User.update({
          where: { id: context.user.id },
          data: { credits: { decrement: 1 } },
        }),
      );
    } else {
      throw new HttpError(
        402,
        "User has no subscription and is out of credits",
      );
    }
  }

  // The first element is always the created animation (the create is pushed
  // before any credit update), so the cast is safe.
  const [animation] = await prisma.$transaction(transactions);
  return animation as HtmlAnimation;
};

const deleteHtmlAnimationInputSchema = z.object({
  id: z.string().min(1),
});

type DeleteHtmlAnimationInput = z.infer<typeof deleteHtmlAnimationInputSchema>;

export const deleteHtmlAnimation: DeleteHtmlAnimation<
  DeleteHtmlAnimationInput,
  HtmlAnimation
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { id } = ensureArgsSchemaOrThrowHttpError(
    deleteHtmlAnimationInputSchema,
    rawArgs,
  );

  // Scoping by userId prevents users from deleting other users' animations.
  return context.entities.HtmlAnimation.delete({
    where: {
      id,
      user: { id: context.user.id },
    },
  });
};

export const getHtmlAnimations: GetHtmlAnimations<
  void,
  HtmlAnimation[]
> = async (_args, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }
  return context.entities.HtmlAnimation.findMany({
    where: {
      user: { id: context.user.id },
    },
    orderBy: {
      createdAt: "desc",
    },
  });
};

async function generateHtmlAnimationWithGpt(
  prompt: string,
): Promise<HtmlAnimationOutput | null> {
  const completion = await openAi.chat.completions.create({
    model: env.OPENAI_MODEL ?? DEFAULT_MODEL,
    messages: [
      {
        role: "system",
        content:
          "You are an expert front-end engineer who turns a short text prompt into a small, " +
          "self-contained HTML animation. Return a single complete HTML document with a doctype, " +
          "a <head> that inlines all CSS (keyframes/transitions/animations) inside a <style> tag, " +
          "and a <body> containing the animated element(s). You may use vanilla JavaScript inside " +
          "an inline <script> tag for interactivity. You MUST NOT reference any external resource: " +
          "no <script src>, no <link href>, no external images/fonts/CDNs — inline everything. " +
          "Keep the output focused and under ~200 lines.",
      },
      {
        role: "user",
        content: prompt,
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "renderHtmlAnimation",
          description: "Renders a self-contained HTML animation from a prompt",
          parameters: z.toJSONSchema(htmlAnimationOutputSchema),
        },
      },
    ],
    tool_choice: {
      type: "function",
      function: {
        name: "renderHtmlAnimation",
      },
    },
    temperature: 0.7,
  });

  const gptResponse = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;

  return gptResponse !== undefined
    ? htmlAnimationOutputSchema.parse(JSON.parse(gptResponse))
    : null;
}
