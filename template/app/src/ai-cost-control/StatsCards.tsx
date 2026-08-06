import type { CostStats } from './types';

interface Props {
  stats: CostStats | null;
  loading: boolean;
}

/**
 * AI 使用统计卡片组
 * 展示今日调用次数、成功率、费用等关键指标
 */
export function StatsCards({ stats, loading }: Props) {
  if (loading) {
    return (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {[...Array(4)].map((_, i) => (
          <div
            key={i}
            className="bg-white dark:bg-boxdark rounded-lg p-5 border border-stroke dark:border-strokedark animate-pulse"
          >
            <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-2/3 mb-3" />
            <div className="h-8 bg-gray-200 dark:bg-gray-700 rounded w-1/2" />
          </div>
        ))}
      </div>
    );
  }

  if (!stats) return null;

  const cards = [
    {
      label: '今日调用',
      value: stats.todayCalls,
      sub: `${stats.todaySuccessCalls} 成功 / ${stats.todayErrorCalls} 失败`,
    },
    {
      label: '限流次数',
      value: stats.todayRateLimitedCalls,
      sub: stats.todayRateLimitedCalls > 0 ? '⚠️ 有请求被限流' : '✅ 无限流',
    },
    {
      label: '今日费用',
      value: `$${stats.todayCostUsd.toFixed(4)}`,
      sub: `本月累计 $${stats.monthCostUsd.toFixed(2)}`,
    },
    {
      label: '累计调用',
      value: stats.totalCalls,
      sub: `累计费用 $${stats.totalCostUsd.toFixed(2)}`,
    },
  ];

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
      {cards.map((card) => (
        <div
          key={card.label}
          className="bg-white dark:bg-boxdark rounded-lg p-5 border border-stroke dark:border-strokedark"
        >
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">
            {card.label}
          </p>
          <p className="text-2xl font-bold text-black dark:text-white mb-1">
            {card.value}
          </p>
          <p className="text-xs text-gray-400 dark:text-gray-500">{card.sub}</p>
        </div>
      ))}
    </div>
  );
}
