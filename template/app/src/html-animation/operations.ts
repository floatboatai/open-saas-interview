import type { AnimationRecord, User } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import type {
  DeleteAnimationRecord,
  GenerateAnimation,
  GetAnimationRecords,
} from "wasp/server/operations";
import * as z from "zod";
import { SubscriptionStatus } from "../payment/plans";
import {
  createOpenAiClient,
  getOpenAiChatModel,
} from "../server/openaiClient";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  generateAnimationModelResultSchema,
  getHtmlAnimationConstraintViolation,
} from "./animation";
import {
  deleteExportVideoFile,
  getExportJobOutputPath,
} from "./exportStorage";

const openAi = createOpenAiClient();

const generateAnimationInputSchema = z.object({
  // 动画 Prompt
  prompt: z.string().trim().min(1, "动画 Prompt 不能为空").max(4000),
});

type GenerateAnimationInput = z.infer<typeof generateAnimationInputSchema>;

/**
 * 根据动画 Prompt 生成自包含 CSS HTML 动画，并写入动画记录。
 * 需登录；无订阅时每次成功扣 1 credit。
 */
export const generateAnimation: GenerateAnimation<
  GenerateAnimationInput,
  AnimationRecord
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }

  const { prompt } = ensureArgsSchemaOrThrowHttpError(
    generateAnimationInputSchema,
    rawArgs,
  );

  if (!isUserSubscribed(context.user) && context.user.credits <= 0) {
    throw new HttpError(
      402,
      "User has no subscription and is out of credits",
    );
  }

  const modelResult = await generateHtmlAnimationWithModel(prompt);
  if (modelResult === null) {
    throw new HttpError(
      500,
      "Encountered a problem in communication with OpenAI",
    );
  }

  const violation = getHtmlAnimationConstraintViolation(modelResult.html);
  if (violation) {
    throw new HttpError(502, violation);
  }

  const createRecord = context.entities.AnimationRecord.create({
    data: {
      prompt,
      title: modelResult.title.trim(),
      html: modelResult.html,
      user: { connect: { id: context.user.id } },
    },
  });

  // 成功落库后再扣费；与落库同一事务，避免只扣费未落库
  if (!isUserSubscribed(context.user)) {
    const [record] = await prisma.$transaction([
      createRecord,
      context.entities.User.update({
        where: { id: context.user.id },
        data: { credits: { decrement: 1 } },
      }),
    ]);
    return record;
  }

  return createRecord;
};

/**
 * 列出当前用户的动画记录（新到旧）。
 */
export const getAnimationRecords: GetAnimationRecords<
  void,
  AnimationRecord[]
> = async (_args, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  return context.entities.AnimationRecord.findMany({
    where: { userId: context.user.id },
    orderBy: { createdAt: "desc" },
  });
};

const deleteAnimationRecordInputSchema = z.object({
  id: z.string().min(1),
});

type DeleteAnimationRecordInput = z.infer<
  typeof deleteAnimationRecordInputSchema
>;

/**
 * 删除当前用户拥有的一条动画记录。
 * 先尽力清理关联导出任务的本地视频文件，再删记录（DB 级联删导出任务行）。
 */
export const deleteAnimationRecord: DeleteAnimationRecord<
  DeleteAnimationRecordInput,
  AnimationRecord
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const { id } = ensureArgsSchemaOrThrowHttpError(
    deleteAnimationRecordInputSchema,
    rawArgs,
  );

  const existing = await context.entities.AnimationRecord.findFirst({
    where: { id, userId: context.user.id },
  });

  if (!existing) {
    throw new HttpError(404, "动画记录不存在或无权删除");
  }

  const exportJobs = await context.entities.ExportJob.findMany({
    where: { animationRecordId: id, userId: context.user.id },
    select: { id: true, userId: true, format: true, filePath: true },
  });

  for (const job of exportJobs) {
    const filePath =
      job.filePath ??
      getExportJobOutputPath(job.userId, job.id, job.format);
    await deleteExportVideoFile(filePath);
  }

  return context.entities.AnimationRecord.delete({
    where: { id },
  });
};

function isUserSubscribed(user: User) {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

/**
 * 调用模型生成动画标题与自包含 HTML。
 */
async function generateHtmlAnimationWithModel(prompt: string) {
  try {
    const completion = await openAi.chat.completions.create({
      model: getOpenAiChatModel(),
      messages: [
        {
          role: "system",
          content: [
            "You are an expert at creating beautiful CSS-only HTML animations.",
            "Given the user's animation prompt, produce:",
            "1) a short title (prefer Chinese if the prompt is Chinese),",
            "2) a full self-contained HTML document.",
            "HARD RULES for html:",
            "- Must be a complete HTML document (html/head/body).",
            "- Animation must use ONLY inline CSS and @keyframes (style tags OK).",
            "- NO <script>, NO inline event handlers, NO external URLs (no http/https links, no CDN).",
            "- NO <link>, NO <iframe>, NO images from remote sources.",
            "- Prefer a visually clear animation filling the viewport.",
            "You MUST call the submitHtmlAnimation tool with the result.",
          ].join(" "),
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
            name: "submitHtmlAnimation",
            description: "Submit animation title and self-contained HTML",
            parameters: z.toJSONSchema(generateAnimationModelResultSchema),
          },
        },
      ],
      tool_choice: "auto",
      temperature: 0.5,
    });

    const toolCallArguments = completion.choices[0]?.message.tool_calls?.find(
      (call) => call.type === "function",
    )?.function.arguments;

    if (toolCallArguments === undefined) {
      console.error(
        "generateHtmlAnimationWithModel: no tool call",
        completion.choices[0]?.message?.content?.slice(0, 200),
      );
      return null;
    }

    return generateAnimationModelResultSchema.parse(
      JSON.parse(toolCallArguments),
    );
  } catch (err) {
    if (err instanceof HttpError) {
      throw err;
    }
    const message =
      err instanceof Error ? err.message : "Unknown OpenAI-compatible API error";
    console.error("generateHtmlAnimationWithModel failed:", message);
    throw new HttpError(502, message);
  }
}
