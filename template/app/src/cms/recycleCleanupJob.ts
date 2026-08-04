import { type CmsRecycleCleanupJob } from "wasp/server/jobs";
import { recordCmsOperationLog } from "./service/auditLog";
import { CMS_RECYCLE_BIN_RETENTION_DAYS } from "./post/constants";

/**
 * Doc 1.3.2/3.4.9: recycle-bin posts older than 7 days are purged
 * automatically. `operatorId: null` marks these log entries as
 * system-triggered (see CmsOperationLog.operatorId in schema.prisma).
 * Per doc 6.4.2, one post's cleanup failing must not abort the batch —
 * each deletion is individually try/caught and logged to the server
 * console for follow-up.
 */
export const cmsRecycleCleanupJob: CmsRecycleCleanupJob<never, void> = async (
  _args,
  context,
) => {
  const cutoff = new Date();
  cutoff.setUTCDate(cutoff.getUTCDate() - CMS_RECYCLE_BIN_RETENTION_DAYS);

  const stalePosts = await context.entities.CmsPost.findMany({
    where: { status: "deleted", deleteTime: { lte: cutoff } },
    select: { id: true, title: true },
  });

  for (const post of stalePosts) {
    try {
      await context.entities.CmsPost.delete({ where: { id: post.id } });
      await recordCmsOperationLog(context, {
        operatorId: null,
        operateType: "permanent_delete",
        targetId: post.id,
        operateDesc: `系统自动清理：《${post.title}》在回收站保留满 ${CMS_RECYCLE_BIN_RETENTION_DAYS} 天，已永久删除`,
      });
    } catch (error) {
      console.error(`CMS recycle bin auto-cleanup failed for post ${post.id}:`, error);
    }
  }
};
