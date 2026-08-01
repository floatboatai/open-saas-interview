import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import { getAiCallLogs, useQuery } from "wasp/client/operations";

import { Button } from "../../../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../../client/components/ui/card";
import { Input } from "../../../client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../client/components/ui/select";
import { cn } from "../../../client/utils";
import { Breadcrumb } from "../../layout/Breadcrumb";
import { DefaultLayout } from "../../layout/DefaultLayout";

/**
 * @author fxbin
 * @description AI 调用日志列表页
 *
 * Admin 专用页面，展示每次 AI 调用的明细记录。
 * 支持按状态、用户 ID、时间范围筛选，分页浏览。
 * 数据通过 getAiCallLogs query 获取，筛选条件变化自动重置到第 1 页。
 */

/**
 * AI 调用状态常量（前端副本）
 *
 * 与 src/demo-ai-app/callLog.ts 中的 AiCallStatus 保持一致。
 * 前端不能直接导入 callLog.ts（该文件含 wasp/server 依赖），
 * 因此在此定义前端使用的状态值，避免引入服务端代码。
 */
const AI_CALL_STATUS = {
  Pending: "pending",
  Success: "success",
  Failed: "failed",
  Refunded: "refunded",
} as const;

/**
 * AI 调用状态值类型（前端副本）
 *
 * 与 src/demo-ai-app/callLog.ts 中的 AiCallStatus 类型保持一致。
 * 前端不能直接导入 callLog.ts 的 AiCallStatus 类型（该文件含 wasp/server 依赖），
 * 因此基于本地 AI_CALL_STATUS 常量推导出等价的字面量联合类型。
 */
type AiCallStatusValue = (typeof AI_CALL_STATUS)[keyof typeof AI_CALL_STATUS];

/** 默认每页条数，与后端 DEFAULT_PAGE_SIZE 保持一致 */
const DEFAULT_PAGE_SIZE = 10;

/** "全部状态"对应的 value，不传 status 到后端 */
const STATUS_ALL_VALUE = "all";

/** 状态筛选下拉选项 */
const STATUS_OPTIONS = [
  { value: STATUS_ALL_VALUE, label: "All Status" },
  { value: AI_CALL_STATUS.Pending, label: "Pending" },
  { value: AI_CALL_STATUS.Success, label: "Success" },
  { value: AI_CALL_STATUS.Failed, label: "Failed" },
  { value: AI_CALL_STATUS.Refunded, label: "Refunded" },
] as const;

/** 错误信息预览最大长度，超出部分以省略号展示 */
const ERROR_MESSAGE_PREVIEW_LENGTH = 80;

/** 用户 ID 截断展示长度，完整 ID 过长影响表格布局 */
const USER_ID_PREVIEW_LENGTH = 8;

/**
 * 根据调用状态返回徽章样式类名
 *
 * success 绿色、failed 红色、pending 黄色、其它（含 refunded）灰色
 *
 * @param status 调用状态字符串
 * @returns Tailwind 类名字符串
 */
function getStatusClassName(status: string): string {
  switch (status) {
    case AI_CALL_STATUS.Success:
      return "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400";
    case AI_CALL_STATUS.Failed:
      return "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400";
    case AI_CALL_STATUS.Pending:
      return "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400";
    default:
      return "bg-muted text-muted-foreground";
  }
}

/**
 * 截断文本到指定长度并补省略号
 *
 * @param text 原始文本
 * @param maxLength 最大长度
 * @returns 截断后的文本
 */
function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return text.slice(0, maxLength) + "...";
}

/**
 * AI 调用日志列表页面
 *
 * 顶部筛选栏（状态/用户/时间范围）+ 明细表格 + 底部分页。
 */
export function AiCallLogsPage({ user }: { user: AuthUser }) {
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string>(STATUS_ALL_VALUE);
  const [userIdFilter, setUserIdFilter] = useState("");
  const [startDateFilter, setStartDateFilter] = useState("");
  const [endDateFilter, setEndDateFilter] = useState("");

  const queryArgs = {
    page,
    pageSize: DEFAULT_PAGE_SIZE,
    ...(statusFilter !== STATUS_ALL_VALUE
      ? { status: statusFilter as AiCallStatusValue }
      : {}),
    ...(userIdFilter ? { userId: userIdFilter } : {}),
    ...(startDateFilter
      ? { startDate: new Date(startDateFilter).toISOString() }
      : {}),
    ...(endDateFilter
      ? { endDate: new Date(endDateFilter).toISOString() }
      : {}),
  };

  const { data, isLoading, error } = useQuery(getAiCallLogs, queryArgs);

  const handleResetFilters = () => {
    setStatusFilter(STATUS_ALL_VALUE);
    setUserIdFilter("");
    setStartDateFilter("");
    setEndDateFilter("");
    setPage(1);
  };

  const hasFilters =
    statusFilter !== STATUS_ALL_VALUE ||
    userIdFilter !== "" ||
    startDateFilter !== "" ||
    endDateFilter !== "";

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="AI Call Logs" />
      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Filters</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-end gap-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-muted-foreground text-xs font-medium">
                  Status
                </label>
                <Select
                  value={statusFilter}
                  onValueChange={(value) => {
                    setStatusFilter(value);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUS_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-muted-foreground text-xs font-medium">
                  User ID
                </label>
                <Input
                  placeholder="Filter by user ID"
                  className="w-64"
                  value={userIdFilter}
                  onChange={(event) => {
                    setUserIdFilter(event.currentTarget.value);
                    setPage(1);
                  }}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-muted-foreground text-xs font-medium">
                  Start Date
                </label>
                <Input
                  type="date"
                  className="w-44"
                  value={startDateFilter}
                  onChange={(event) => {
                    setStartDateFilter(event.currentTarget.value);
                    setPage(1);
                  }}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-muted-foreground text-xs font-medium">
                  End Date
                </label>
                <Input
                  type="date"
                  className="w-44"
                  value={endDateFilter}
                  onChange={(event) => {
                    setEndDateFilter(event.currentTarget.value);
                    setPage(1);
                  }}
                />
              </div>

              {hasFilters && (
                <Button variant="outline" onClick={handleResetFilters}>
                  Reset
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {error && (
          <Card>
            <CardContent className="pt-6">
              <p className="text-destructive text-sm">
                加载失败：{error.message}
              </p>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>
              Call Logs{data ? ` (${data.total})` : ""}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <p className="text-muted-foreground py-8 text-center text-sm">
                加载中...
              </p>
            ) : !data || data.items.length === 0 ? (
              <p className="text-muted-foreground py-8 text-center text-sm">
                暂无数据
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left">
                      <th className="pb-2 pr-4 font-medium">Time</th>
                      <th className="pb-2 pr-4 font-medium">User</th>
                      <th className="pb-2 pr-4 font-medium">Status</th>
                      <th className="pb-2 pr-4 text-right font-medium">
                        Tokens
                      </th>
                      <th className="pb-2 pr-4 text-right font-medium">
                        Cost
                      </th>
                      <th className="pb-2 pr-4 text-right font-medium">
                        Duration
                      </th>
                      <th className="pb-2 pr-4 font-medium">Error</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((log) => (
                      <tr key={log.id} className="border-b last:border-0">
                        <td className="text-muted-foreground py-2 pr-4">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2 pr-4">
                          <div className="flex flex-col">
                            <span>{log.email || "-"}</span>
                            <span className="text-muted-foreground text-xs">
                              {log.username ||
                                log.userId.slice(0, USER_ID_PREVIEW_LENGTH)}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 pr-4">
                          <span
                            className={cn(
                              "inline-block rounded px-2 py-0.5 text-xs font-medium",
                              getStatusClassName(log.status),
                            )}
                          >
                            {log.status}
                          </span>
                        </td>
                        <td className="py-2 pr-4 text-right">
                          {log.tokensUsed ?? "-"}
                        </td>
                        <td className="py-2 pr-4 text-right">
                          {log.costUsd !== null
                            ? `$${log.costUsd.toFixed(6)}`
                            : "-"}
                        </td>
                        <td className="py-2 pr-4 text-right">
                          {log.durationMs !== null
                            ? `${log.durationMs}ms`
                            : "-"}
                        </td>
                        <td className="text-muted-foreground py-2 pr-4 text-xs">
                          {log.errorMessage
                            ? truncate(
                                log.errorMessage,
                                ERROR_MESSAGE_PREVIEW_LENGTH,
                              )
                            : "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {data && data.totalPages > 1 && (
          <div className="flex items-center justify-between">
            <p className="text-muted-foreground text-xs">
              Page {data.page} of {data.totalPages} · {data.total} records
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
                Prev
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= data.totalPages}
                onClick={() => setPage((prev) => prev + 1)}
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </DefaultLayout>
  );
}
