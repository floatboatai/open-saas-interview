import { type CmsTag } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import {
  type CreateCmsTag,
  type DeleteCmsTag,
  type GetAllCmsTags,
  type UpdateCmsTag,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../../server/validation";
import { recordCmsOperationLog } from "../service/auditLog";
import { requireCmsAdmin, requireCmsAuthor } from "../service/authz";

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

//#region Create (Editor+) / list (Editor+)
const createCmsTagInputSchema = z.object({
  tagName: z.string().nonempty("标签名称不能为空").max(32),
  color: z
    .string()
    .regex(HEX_COLOR_PATTERN, "请输入合法的十六进制颜色值")
    .default("#666666"),
});

type CreateCmsTagInput = z.infer<typeof createCmsTagInputSchema>;

export const createCmsTag: CreateCmsTag<CreateCmsTagInput, CmsTag> = async (
  rawArgs,
  context,
) => {
  const profile = await requireCmsAuthor(context);
  const args = ensureArgsSchemaOrThrowHttpError(createCmsTagInputSchema, rawArgs);

  const existing = await prisma.cmsTag.findFirst({
    where: { tagName: { equals: args.tagName, mode: "insensitive" } },
  });
  if (existing) {
    throw new HttpError(400, "标签名称已存在");
  }

  const tag = await context.entities.CmsTag.create({ data: args });

  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "create_tag",
    targetId: tag.id,
    operateDesc: `新增标签「${tag.tagName}」`,
  });

  return tag;
};

export const getAllCmsTags: GetAllCmsTags<void, CmsTag[]> = async (
  _args,
  context,
) => {
  await requireCmsAuthor(context);
  return context.entities.CmsTag.findMany({ orderBy: { tagName: "asc" } });
};
//#endregion

//#region Update / delete (Admin only, per doc 1.2 role table)
const updateCmsTagInputSchema = z.object({
  id: z.string().nonempty(),
  tagName: z.string().nonempty().max(32).optional(),
  color: z.string().regex(HEX_COLOR_PATTERN).optional(),
});

type UpdateCmsTagInput = z.infer<typeof updateCmsTagInputSchema>;

export const updateCmsTag: UpdateCmsTag<UpdateCmsTagInput, CmsTag> = async (
  rawArgs,
  context,
) => {
  const profile = await requireCmsAdmin(context);
  const args = ensureArgsSchemaOrThrowHttpError(updateCmsTagInputSchema, rawArgs);

  if (args.tagName) {
    const conflict = await prisma.cmsTag.findFirst({
      where: {
        tagName: { equals: args.tagName, mode: "insensitive" },
        NOT: { id: args.id },
      },
    });
    if (conflict) {
      throw new HttpError(400, "标签名称已存在");
    }
  }

  const tag = await context.entities.CmsTag.update({
    where: { id: args.id },
    data: { tagName: args.tagName, color: args.color },
  });

  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "update_tag",
    targetId: tag.id,
    operateDesc: `编辑标签「${tag.tagName}」`,
  });

  return tag;
};

const deleteCmsTagInputSchema = z.object({ id: z.string().nonempty() });
type DeleteCmsTagInput = z.infer<typeof deleteCmsTagInputSchema>;

export const deleteCmsTag: DeleteCmsTag<
  DeleteCmsTagInput,
  { id: string }
> = async (rawArgs, context) => {
  const profile = await requireCmsAdmin(context);
  const { id } = ensureArgsSchemaOrThrowHttpError(deleteCmsTagInputSchema, rawArgs);

  const tag = await context.entities.CmsTag.findUnique({
    where: { id },
    include: { _count: { select: { posts: true } } },
  });
  if (!tag) {
    throw new HttpError(404, "Tag not found.");
  }
  if (tag._count.posts > 0) {
    throw new HttpError(
      400,
      `该标签仍被 ${tag._count.posts} 篇文章使用，无法删除`,
    );
  }

  await context.entities.CmsTag.delete({ where: { id } });

  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "delete_tag",
    targetId: id,
    operateDesc: `删除标签「${tag.tagName}」`,
  });

  return { id };
};
//#endregion
