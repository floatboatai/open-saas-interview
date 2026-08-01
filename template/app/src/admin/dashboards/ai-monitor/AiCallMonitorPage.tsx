import {
  Activity,
  AlertTriangle,
  CheckCircle,
  DollarSign,
} from "lucide-react";
import { type AuthUser } from "wasp/auth";
import { getAiCallStats, useQuery } from "wasp/client/operations";

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../../client/components/ui/card";
import { cn } from "../../../client/utils";
import { Breadcrumb } from "../../layout/Breadcrumb";
import { DefaultLayout } from "../../layout/DefaultLayout";

/**
 * @author fxbin
 * @description AI 调用监控页
 *
 * Admin 专用页面，展示 AI 调用的总量、失败率、总成本与 Top 用户排名。
 * 数据通过 getAiCallStats query 聚合获取，页面加载时自动请求。
 */

/**
 * 统计卡片属性
 */
interface StatCardProps {
  /** 卡片标题 */
  title: string;
  /** 展示数值 */
  value: string | number;
  /** 图标元素 */
  icon: React.ReactNode;
  /** 是否加载中 */
  isLoading: boolean;
  /** 辅助描述文本 */
  description?: string;
  /** 值的样式类名（用于强调色） */
  valueClassName?: string;
}

/**
 * 统计卡片
 * 统一的数字展示卡片，含图标、标题、数值与可选描述
 */
function StatCard({
  title,
  value,
  icon,
  isLoading,
  description,
  valueClassName,
}: StatCardProps) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-muted-foreground text-sm font-medium">
          {title}
        </CardTitle>
        {icon}
      </CardHeader>
      <CardContent>
        <div className={cn("text-2xl font-bold", valueClassName)}>
          {isLoading ? "--" : value}
        </div>
        {description && (
          <p className="text-muted-foreground mt-1 text-xs">{description}</p>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * AI 调用监控页面
 *
 * 展示 4 个核心指标卡片 + Top 10 用户成本排名表格。
 * 数据为空时展示空状态提示。
 */
export function AiCallMonitorPage({ user }: { user: AuthUser }) {
  const { data: stats, isLoading, error } = useQuery(getAiCallStats);

  const failureRatePercent =
    stats && stats.totalCalls > 0
      ? (stats.failureRate * 100).toFixed(1) + "%"
      : "0%";

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="AI Monitor" />
      <div className="flex flex-col gap-10">
        {error && (
          <Card>
            <CardContent className="pt-6">
              <p className="text-destructive text-sm">
                加载失败：{error.message}
              </p>
            </CardContent>
          </Card>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            title="Total Calls"
            value={stats?.totalCalls ?? 0}
            icon={<Activity className="text-muted-foreground h-5 w-5" />}
            isLoading={isLoading}
            description="成功 + 失败"
          />
          <StatCard
            title="Failure Rate"
            value={failureRatePercent}
            icon={<AlertTriangle className="h-5 w-5 text-orange-500" />}
            isLoading={isLoading}
            description={`${stats?.failedCount ?? 0} 次失败 / ${stats?.successCount ?? 0} 次成功`}
            valueClassName="text-orange-500"
          />
          <StatCard
            title="Total Cost"
            value={`$${(stats?.totalCostUsd ?? 0).toFixed(4)}`}
            icon={<DollarSign className="h-5 w-5 text-green-500" />}
            isLoading={isLoading}
            description="累计估算成本"
            valueClassName="text-green-600"
          />
          <StatCard
            title="Success Count"
            value={stats?.successCount ?? 0}
            icon={<CheckCircle className="h-5 w-5 text-green-500" />}
            isLoading={isLoading}
            description="成功调用次数"
          />
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Top 10 Users by Cost</CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <p className="text-muted-foreground py-8 text-center text-sm">
                加载中...
              </p>
            ) : !stats || stats.topUsersByCost.length === 0 ? (
              <p className="text-muted-foreground py-8 text-center text-sm">
                暂无数据
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left">
                      <th className="pb-2 pr-4 font-medium">#</th>
                      <th className="pb-2 pr-4 font-medium">Email</th>
                      <th className="pb-2 pr-4 font-medium">Username</th>
                      <th className="pb-2 pr-4 text-right font-medium">
                        Calls
                      </th>
                      <th className="pb-2 pr-4 text-right font-medium">
                        Cost
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.topUsersByCost.map((u, index) => (
                      <tr key={u.userId} className="border-b last:border-0">
                        <td className="py-2 pr-4 text-muted-foreground">
                          {index + 1}
                        </td>
                        <td className="py-2 pr-4">{u.email || "-"}</td>
                        <td className="py-2 pr-4">{u.username || "-"}</td>
                        <td className="py-2 pr-4 text-right">{u.totalCalls}</td>
                        <td className="py-2 pr-4 text-right font-medium">
                          ${u.totalCostUsd.toFixed(4)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </DefaultLayout>
  );
}
