import { useState } from "react";
import { getCmsOperationLogList, useQuery } from "wasp/client/operations";
import { CmsLayout } from "../components/layout/CmsLayout";
import { DiffSnapshotView } from "../components/DiffSnapshotView";
import { Pagination } from "../components/Pagination";
import { type CmsOperationLogWithOperator } from "../log/operations";

const OPERATE_TYPE_LABELS: Record<string, string> = {
  login: "登录",
  update_pwd: "修改密码",
  reset_pwd: "重置密码",
  create_author: "创建账号",
  update_author: "更新账号",
  create_post: "创建文章",
  edit_post: "编辑文章",
  submit_review: "提交审核",
  review_pass: "审核通过",
  review_reject: "审核驳回",
  archive_post: "归档文章",
  move_recycle: "移入回收站",
  recycle_revert: "回收站恢复",
  permanent_delete: "永久删除",
  create_tag: "创建标签",
  update_tag: "更新标签",
  delete_tag: "删除标签",
  rebuild_sitemap: "刷新 Sitemap",
  batch_operation: "批量操作",
};

export function LogPage() {
  const [pageNum, setPageNum] = useState(1);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { data, isLoading } = useQuery(getCmsOperationLogList, { pageNum, pageSize: 20 });

  const logs: CmsOperationLogWithOperator[] = data?.list ?? [];

  return (
    <CmsLayout>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">操作日志</h1>

        <div className="rounded-md border">
          <div className="bg-muted/40 grid grid-cols-12 gap-2 border-b px-4 py-3 text-sm font-medium">
            <div className="col-span-2">操作人</div>
            <div className="col-span-2">操作类型</div>
            <div className="col-span-5">详情</div>
            <div className="col-span-3">时间</div>
          </div>

          {isLoading && <div className="text-muted-foreground p-4 text-sm">加载中...</div>}
          {!isLoading && logs.length === 0 && (
            <div className="text-muted-foreground p-4 text-sm">暂无日志</div>
          )}

          {logs.map((log) => (
            <div key={log.id} className="border-b px-4 py-3 text-sm">
              <div className="grid grid-cols-12 items-center gap-2">
                <div className="col-span-2">{log.operator?.nickName ?? "系统"}</div>
                <div className="col-span-2">
                  {OPERATE_TYPE_LABELS[log.operateType] ?? log.operateType}
                </div>
                <div className="col-span-5">
                  {log.operateDesc}
                  {log.diffSnapshot && (
                    <button
                      type="button"
                      className="text-primary ml-2 underline"
                      onClick={() => setExpandedId(expandedId === log.id ? null : log.id)}
                    >
                      {expandedId === log.id ? "收起对比" : "查看变更对比"}
                    </button>
                  )}
                </div>
                <div className="text-muted-foreground col-span-3 text-xs">
                  {new Date(log.createdAt).toLocaleString()}
                </div>
              </div>
              {expandedId === log.id && log.diffSnapshot && (
                <div className="mt-3">
                  <DiffSnapshotView
                    snapshot={log.diffSnapshot as { old: Record<string, unknown>; new: Record<string, unknown> }}
                  />
                </div>
              )}
            </div>
          ))}
        </div>

        {data && (
          <Pagination
            pageNum={data.pageNum}
            pageSize={data.pageSize}
            total={data.total}
            onPageChange={setPageNum}
          />
        )}
      </div>
    </CmsLayout>
  );
}
