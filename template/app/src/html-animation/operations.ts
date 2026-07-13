import type { PrismaPromise } from "@prisma/client";
import OpenAI from "openai";
import type { HtmlAnimation, User } from "wasp/entities";
import { env, HttpError, prisma } from "wasp/server";
import type {
  GenerateHtmlAnimation,
  GetHtmlAnimations,
} from "wasp/server/operations";
import * as z from "zod";
import { SubscriptionStatus } from "../payment/plans";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  type GeneratedHtmlAnimation,
  generatedHtmlAnimationSchema,
  type GenerateHtmlAnimationOutput,
} from "./htmlAnimation";
import { assertHtmlSafeForPreview } from "./sanitize";

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });

const generateHtmlAnimationInputSchema = z.object({
  prompt: z.string().trim().min(10).max(2000),
});

type GenerateHtmlAnimationInput = z.infer<
  typeof generateHtmlAnimationInputSchema
>;

export const generateHtmlAnimation: GenerateHtmlAnimation<
  GenerateHtmlAnimationInput,
  GenerateHtmlAnimationOutput
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }

  const { prompt } = ensureArgsSchemaOrThrowHttpError(
    generateHtmlAnimationInputSchema,
    rawArgs,
  );

  if (!isUserSubscribed(context.user) && context.user.credits <= 0) {
    throw new HttpError(402, "User has no subscription and is out of credits");
  }

  const generated = await generateAnimationWithGpt(prompt);
  if (generated === null) {
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  try {
    assertHtmlSafeForPreview(generated.html);
  } catch (err) {
    throw new HttpError(
      422,
      err instanceof Error ? err.message : "Generated HTML failed safety checks",
    );
  }

  const transactions: PrismaPromise<HtmlAnimation | User>[] = [
    context.entities.HtmlAnimation.create({
      data: {
        user: { connect: { id: context.user.id } },
        prompt,
        title: generated.title,
        description: generated.description,
        html: generated.html,
      },
    }),
  ];

  if (!isUserSubscribed(context.user)) {
    transactions.push(
      context.entities.User.update({
        where: { id: context.user.id },
        data: { credits: { decrement: 1 } },
      }),
    );
  }

  const [record] = await prisma.$transaction(transactions);

  return {
    id: record.id,
    prompt: record.prompt,
    title: record.title,
    description: record.description,
    html: record.html,
    createdAt: record.createdAt,
  };
};

export const getHtmlAnimations: GetHtmlAnimations<
  void,
  Pick<
    HtmlAnimation,
    "id" | "createdAt" | "prompt" | "title" | "description" | "html"
  >[]
> = async (_args, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  return context.entities.HtmlAnimation.findMany({
    where: {
      user: {
        id: context.user.id,
      },
    },
    orderBy: {
      createdAt: "desc",
    },
    take: 12,
    select: {
      id: true,
      createdAt: true,
      prompt: true,
      title: true,
      description: true,
      html: true,
    },
  });
};

function isUserSubscribed(user: User) {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

async function generateAnimationWithGpt(
  prompt: string,
): Promise<GeneratedHtmlAnimation | null> {
  const completion = await openAi.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [
      {
        role: "system",
        content: `You are an expert creative coder who builds beautiful, self-contained HTML/CSS animations.
Rules:
- Return ONE complete HTML document with inline CSS and optional inline JavaScript only.
- Use CSS animations, transforms, gradients, or canvas — keep it visually polished.
- Center the animation in the viewport with a pleasant background.
- NO external URLs (no CDN links, images, fonts, or fetch calls).
- NO inline event handlers (no onclick= etc.).
- Include <!DOCTYPE html>, <html>, <head> with viewport meta, and <body>.
- Animation should loop or run for a few seconds and feel complete.`,
      },
      {
        role: "user",
        content: `Create an HTML animation for this prompt:\n\n"""${prompt}"""`,
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "createHtmlAnimation",
          description:
            "Returns a self-contained HTML animation document with title and description",
          parameters: z.toJSONSchema(generatedHtmlAnimationSchema),
        },
      },
    ],
    tool_choice: {
      type: "function",
      function: {
        name: "createHtmlAnimation",
      },
    },
    temperature: 0.9,
  });

  const gptResponse = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;

  return gptResponse !== undefined
    ? generatedHtmlAnimationSchema.parse(JSON.parse(gptResponse))
    : null;
}
