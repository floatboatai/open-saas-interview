import type { PrismaClient } from "@prisma/client";
import type { CmsOperationType } from "@prisma/client";

type LogContext = {
  entities: {
    CmsOperationLog: PrismaClient["cmsOperationLog"];
  };
};

export interface CmsDiffSnapshot {
  old: Record<string, unknown>;
  new: Record<string, unknown>;
}

/**
 * Every mutating CMS operation calls this once it has successfully applied
 * its change, per the doc's "全流程每一步操作生成...操作日志" requirement.
 * `operatorId` is nullable to support system-triggered events (the 7-day
 * recycle bin cleanup job has no human operator).
 */
export async function recordCmsOperationLog(
  context: LogContext,
  args: {
    operatorId: string | null;
    operateType: CmsOperationType;
    targetId?: string | null;
    operateDesc: string;
    diffSnapshot?: CmsDiffSnapshot | null;
  },
): Promise<void> {
  await context.entities.CmsOperationLog.create({
    data: {
      operatorId: args.operatorId,
      operateType: args.operateType,
      targetId: args.targetId ?? null,
      operateDesc: args.operateDesc,
      diffSnapshot: args.diffSnapshot ?? undefined,
    },
  });
}
