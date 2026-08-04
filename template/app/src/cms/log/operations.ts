import { type CmsOperationLog, type CmsOperationType } from "wasp/entities";
import { type GetCmsOperationLogList } from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../../server/validation";
import { requireCmsAdmin } from "../service/authz";

const OPERATION_TYPES = [
  "login",
  "update_pwd",
  "reset_pwd",
  "create_author",
  "update_author",
  "create_post",
  "edit_post",
  "submit_review",
  "review_pass",
  "review_reject",
  "archive_post",
  "move_recycle",
  "recycle_revert",
  "permanent_delete",
  "create_tag",
  "update_tag",
  "delete_tag",
  "rebuild_sitemap",
  "batch_operation",
] as const satisfies readonly CmsOperationType[];

const getCmsOperationLogListInputSchema = z.object({
  pageNum: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
  operatorId: z.string().optional(),
  operateType: z.enum(OPERATION_TYPES).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

type GetCmsOperationLogListInput = z.infer<typeof getCmsOperationLogListInputSchema>;

export type CmsOperationLogWithOperator = CmsOperationLog & {
  operator: { nickName: string } | null;
};

export const getCmsOperationLogList: GetCmsOperationLogList<
  GetCmsOperationLogListInput,
  { pageNum: number; pageSize: number; total: number; list: CmsOperationLogWithOperator[] }
> = async (rawArgs, context) => {
  await requireCmsAdmin(context);
  const args = ensureArgsSchemaOrThrowHttpError(
    getCmsOperationLogListInputSchema,
    rawArgs,
  );

  const where = {
    operatorId: args.operatorId,
    operateType: args.operateType,
    createdAt:
      args.from || args.to
        ? {
            gte: args.from ? new Date(args.from) : undefined,
            lte: args.to ? new Date(args.to) : undefined,
          }
        : undefined,
  };

  const [list, total] = await Promise.all([
    context.entities.CmsOperationLog.findMany({
      where,
      include: { operator: { select: { nickName: true } } },
      orderBy: { createdAt: "desc" },
      skip: (args.pageNum - 1) * args.pageSize,
      take: args.pageSize,
    }),
    context.entities.CmsOperationLog.count({ where }),
  ]);

  return { pageNum: args.pageNum, pageSize: args.pageSize, total, list };
};
