import { useState, useEffect, useCallback } from 'react';
import { useQuery } from 'wasp/client/operations';
import { getAICallLogs, getCostStats } from './operations';
import { StatsCards } from './StatsCards';
import { LogsTable } from './LogsTable';
import type { AICallLogItem, CostStats } from './types';

/**
 * AI 成本仪表盘页面
 * 路由：/admin/ai-cost
 *
 * 💡 React 函数组件 = 一个返回 HTML 的 TypeScript 函数
 *     useState = 组件内部状态（类似 Java 类的 private field）
 *     useEffect = 组件挂载后执行（类似 @PostConstruct）
 *     useQuery   = 调后端查询接口（类似 Feign 调微服务）
 */
export function CostDashboardPage() {
  const [page, setPage] = useState(1);
  const pageSize = 20;

  // 查询成本统计
  const {
    data: stats,
    isLoading: statsLoading,
    error: statsError,
  } = useQuery(getCostStats as any);

  // 查询调用日志
  const {
    data: logsData,
    isLoading: logsLoading,
    error: logsError,
  } = useQuery(getAICallLogs as any, {
    page,
    pageSize,
  });

  // 格式化统计数据
  const formattedStats: CostStats | null = stats
    ? (stats as unknown as CostStats)
    : null;

  // 格式化日志数据
  const logsDataAny = logsData as any;
  const logs: AICallLogItem[] = logsDataAny?.logs ?? [];
  const total: number = logsDataAny?.total ?? 0;

  return (
    <div className="p-6 max-w-7xl mx-auto">
      {/* 页面标题 */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-black dark:text-white">
          AI 成本控制
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
          监控 AI 调用用量、费用和异常情况
        </p>
      </div>

      {/* 错误提示 */}
      {(statsError || logsError) && (
        <div className="mb-4 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg text-red-700 dark:text-red-300 text-sm">
          {String(statsError || logsError)}
        </div>
      )}

      {/* 统计卡片 */}
      <StatsCards stats={formattedStats} loading={statsLoading} />

      {/* 调用日志表格 */}
      <LogsTable
        logs={logs}
        total={total}
        loading={logsLoading}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
      />
    </div>
  );
}
