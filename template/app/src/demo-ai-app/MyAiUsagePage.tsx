import { useMemo, useState } from "react";
import { ApexOptions } from "apexcharts";
import ReactApexChart from "react-apexcharts";
import { getUserAiUsageDetail, useQuery } from "wasp/client/operations";

type RangePreset = "today" | "7d" | "30d" | "90d" | "custom";

function toISODate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function getDatesForPreset(preset: RangePreset): { start: string; end: string } {
  const now = new Date();
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);

  switch (preset) {
    case "today":
      return { start: toISODate(start), end: toISODate(end) };
    case "7d":
      start.setDate(start.getDate() - 6);
      return { start: toISODate(start), end: toISODate(end) };
    case "30d":
      start.setDate(start.getDate() - 29);
      return { start: toISODate(start), end: toISODate(end) };
    case "90d":
      start.setDate(start.getDate() - 89);
      return { start: toISODate(start), end: toISODate(end) };
    case "custom":
      return { start: toISODate(start), end: toISODate(end) };
  }
}

const PRESETS: { value: RangePreset; label: string }[] = [
  { value: "today", label: "今天" },
  { value: "7d", label: "近 7 天" },
  { value: "30d", label: "近 30 天" },
  { value: "90d", label: "近 90 天" },
  { value: "custom", label: "自定义" },
];

const STATUS_LABELS: Record<string, string> = {
  success: "成功",
  rate_limited: "限流",
  concurrency_blocked: "并发拦截",
  failed: "失败",
};

const STATUS_COLORS: Record<string, string> = {
  success: "bg-green-100 text-green-800",
  rate_limited: "bg-yellow-100 text-yellow-800",
  concurrency_blocked: "bg-orange-100 text-orange-800",
  failed: "bg-red-100 text-red-800",
};

export function MyAiUsagePage() {
  const [preset, setPreset] = useState<RangePreset>("30d");
  const { start: defaultStart, end: defaultEnd } = getDatesForPreset("30d");
  const [customStart, setCustomStart] = useState(defaultStart);
  const [customEnd, setCustomEnd] = useState(defaultEnd);
  const [page, setPage] = useState(1);

  const { start, end } =
    preset === "custom"
      ? { start: customStart, end: customEnd }
      : getDatesForPreset(preset);

  const queryArgs = useMemo(
    () => ({ startDate: start, endDate: end, page, pageSize: 20 }),
    [start, end, page],
  );

  const { data, isLoading, error } = useQuery(
    getUserAiUsageDetail,
    { ...queryArgs },
  );

  const handlePresetChange = (p: RangePreset) => {
    setPreset(p);
    setPage(1);
    if (p !== "custom") {
      const { start: s, end: e } = getDatesForPreset(p);
      setCustomStart(s);
      setCustomEnd(e);
    }
  };

  const handleCustomApply = () => {
    setPreset("custom");
    setPage(1);
  };

  if (isLoading && !data) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="text-gray-500">加载中...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="text-red-500">加载失败：{error.message}</div>
      </div>
    );
  }

  if (!data) return null;

  const usagePercent = Math.min(data.quotaUsagePercent, 100);

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      {/* 页面标题 */}
      <div>
        <h1 className="text-3xl font-bold text-gray-900">我的 AI 用量</h1>
        <p className="mt-1 text-gray-600">
          查看 AI 额度、调用统计、成本与详细记录
        </p>
      </div>

      {/* 额度概览卡片 */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        <QuotaCard
          title="月度配额"
          value={`${data.monthlyUsed} / ${data.monthlyQuota}`}
          subtitle={`剩余 ${data.monthlyRemaining} 次`}
          percent={usagePercent}
          resetAt={data.quotaResetAt}
        />
        <StatCard
          title="今日成功调用"
          value={data.todayCalls}
          subtitle={`本周 ${data.weekCalls} · 本月 ${data.monthCalls}`}
          color="blue"
        />
        <StatCard
          title={data.isSubscribed ? "订阅状态" : "剩余额度"}
          value={data.isSubscribed ? "已订阅" : `${data.credits} 次`}
          subtitle={data.isSubscribed ? "无限调用" : "按量计费"}
          color="purple"
        />
        <StatCard
          title="速率限制（每分钟）"
          value={`${data.rateLimitRemaining} / ${data.rateLimitPerMinute}`}
          subtitle={`本小时已用 ${data.rateLimitUsedPerHour} / ${data.rateLimitPerHour} 次`}
          color="green"
        />
      </div>

      {/* 日期筛选器 */}
      <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-gray-700">日期范围：</span>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button
                key={p.value}
                onClick={() => handlePresetChange(p.value)}
                className={`rounded-lg px-3 py-1.5 text-sm transition-colors ${
                  preset === p.value
                    ? "bg-blue-600 text-white"
                    : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          {preset === "custom" && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm"
              />
              <span className="text-gray-500">至</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm"
              />
              <button
                onClick={handleCustomApply}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700"
              >
                应用
              </button>
            </div>
          )}
          <div className="ml-auto text-sm text-gray-500">
            范围：{start} ~ {end}
          </div>
        </div>
      </div>

      {/* 范围汇总卡片 */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        <MiniStat label="总调用" value={data.rangeTotalCalls} />
        <MiniStat
          label="成功率"
          value={
            data.rangeTotalCalls > 0
              ? `${((data.rangeSuccessCalls / data.rangeTotalCalls) * 100).toFixed(1)}%`
              : "-"
          }
        />
        <MiniStat label="总成本" value={`$${data.rangeTotalCost.toFixed(4)}`} />
        <MiniStat label="总 Token" value={data.rangeTotalTokens.toLocaleString()} />
        <MiniStat label="异常数" value={data.rangeAnomalyCount} danger={data.rangeAnomalyCount > 0} />
        <MiniStat
          label="限流/并发拦截"
          value={`${data.rangeRateLimitedCalls}/${data.rangeConcurrencyBlockedCalls}`}
        />
      </div>

      {/* 图表：调用与成本趋势 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="每日调用次数趋势">
          <DailyCallsChart data={data.dailyTrend} />
        </ChartCard>
        <ChartCard title="每日成本趋势（USD）">
          <DailyCostChart data={data.dailyTrend} />
        </ChartCard>
      </div>

      {/* 图表：Token 与状态分布 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="每日 Token 消耗">
          <DailyTokensChart data={data.dailyTrend} />
        </ChartCard>
        <ChartCard title="调用状态分布">
          <StatusPieChart data={data.statusBreakdown} />
        </ChartCard>
      </div>

      {/* 模型使用分布表 */}
      <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-xl font-semibold text-gray-900">
          模型使用分布
        </h2>
        {data.modelBreakdown.length === 0 ? (
          <div className="py-8 text-center text-gray-500">范围内暂无调用</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-gray-600">
                  <th className="px-3 py-2">模型</th>
                  <th className="px-3 py-2">提供商</th>
                  <th className="px-3 py-2">调用次数</th>
                  <th className="px-3 py-2">总成本</th>
                  <th className="px-3 py-2">输入 Token</th>
                  <th className="px-3 py-2">输出 Token</th>
                  <th className="px-3 py-2">总 Token</th>
                </tr>
              </thead>
              <tbody>
                {data.modelBreakdown.map((m) => (
                  <tr key={m.modelId} className="border-b border-gray-100">
                    <td className="px-3 py-2 font-medium text-gray-900">
                      {m.modelName}
                    </td>
                    <td className="px-3 py-2 text-gray-600">{m.provider}</td>
                    <td className="px-3 py-2">{m.callCount}</td>
                    <td className="px-3 py-2">${m.totalCost.toFixed(4)}</td>
                    <td className="px-3 py-2">{m.totalInputTokens.toLocaleString()}</td>
                    <td className="px-3 py-2">{m.totalOutputTokens.toLocaleString()}</td>
                    <td className="px-3 py-2">{m.totalTokens.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 详细调用记录 */}
      <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-semibold text-gray-900">详细调用记录</h2>
          <span className="text-sm text-gray-500">
            第 {data.page} / {data.totalPages} 页 · 共 {data.rangeTotalCalls} 条
          </span>
        </div>
        {data.calls.length === 0 ? (
          <div className="py-8 text-center text-gray-500">范围内暂无调用</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-gray-600">
                  <th className="px-3 py-2">时间</th>
                  <th className="px-3 py-2">模型</th>
                  <th className="px-3 py-2">动作</th>
                  <th className="px-3 py-2">状态</th>
                  <th className="px-3 py-2">输入</th>
                  <th className="px-3 py-2">输出</th>
                  <th className="px-3 py-2">总 Token</th>
                  <th className="px-3 py-2">成本</th>
                  <th className="px-3 py-2">延迟</th>
                  <th className="px-3 py-2">备注</th>
                </tr>
              </thead>
              <tbody>
                {data.calls.map((log) => (
                  <tr key={log.id} className="border-b border-gray-100">
                    <td className="px-3 py-2 text-gray-900">
                      {new Date(log.createdAt).toLocaleString("zh-CN")}
                    </td>
                    <td className="px-3 py-2">
                      <div className="text-gray-900">{log.modelName}</div>
                      <div className="text-xs text-gray-500">{log.modelProvider}</div>
                    </td>
                    <td className="px-3 py-2 text-gray-600">{log.action}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-2 py-1 text-xs ${STATUS_COLORS[log.status] ?? "bg-gray-100 text-gray-800"}`}
                      >
                        {STATUS_LABELS[log.status] ?? log.status}
                      </span>
                    </td>
                    <td className="px-3 py-2">{log.inputTokens ?? "-"}</td>
                    <td className="px-3 py-2">{log.outputTokens ?? "-"}</td>
                    <td className="px-3 py-2">{log.totalTokens ?? "-"}</td>
                    <td className="px-3 py-2">
                      {log.costUsd != null ? `$${log.costUsd.toFixed(4)}` : "-"}
                    </td>
                    <td className="px-3 py-2">{log.latencyMs ?? "-"}ms</td>
                    <td className="px-3 py-2 max-w-[200px] truncate text-xs text-gray-500">
                      {log.isAnomaly ? "⚠ 异常" : log.errorMessage ?? ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 分页 */}
        {data.totalPages > 1 && (
          <div className="mt-4 flex items-center justify-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-50"
            >
              上一页
            </button>
            <span className="text-sm text-gray-600">
              {page} / {data.totalPages}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
              disabled={page >= data.totalPages}
              className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-50"
            >
              下一页
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

//#region 组件

function QuotaCard({
  title,
  value,
  subtitle,
  percent,
  resetAt,
}: {
  title: string;
  value: string;
  subtitle: string;
  percent: number;
  resetAt: Date | null;
}) {
  return (
    <div className="rounded-lg border border-blue-200 bg-gradient-to-br from-blue-50 to-indigo-50 p-5 shadow-sm">
      <div className="text-sm text-gray-600">{title}</div>
      <div className="mt-1 text-2xl font-bold text-gray-900">{value}</div>
      <div className="mt-2 h-2 rounded-full bg-gray-200">
        <div
          className="h-2 rounded-full bg-blue-600 transition-all"
          style={{ width: `${percent}%` }}
        />
      </div>
      <div className="mt-2 text-xs text-gray-500">
        {subtitle}
        {resetAt && ` · 重置于 ${new Date(resetAt).toLocaleDateString("zh-CN")}`}
      </div>
    </div>
  );
}

function StatCard({
  title,
  value,
  subtitle,
  color,
}: {
  title: string;
  value: string | number;
  subtitle: string;
  color: "blue" | "purple" | "green";
}) {
  const colorMap = {
    blue: "from-blue-50 to-cyan-50 border-blue-200",
    purple: "from-purple-50 to-pink-50 border-purple-200",
    green: "from-green-50 to-emerald-50 border-green-200",
  };
  return (
    <div
      className={`rounded-lg border bg-gradient-to-br p-5 shadow-sm ${colorMap[color]}`}
    >
      <div className="text-sm text-gray-600">{title}</div>
      <div className="mt-1 text-2xl font-bold text-gray-900">{value}</div>
      <div className="mt-2 text-xs text-gray-500">{subtitle}</div>
    </div>
  );
}

function MiniStat({
  label,
  value,
  danger,
}: {
  label: string;
  value: string | number;
  danger?: boolean;
}) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
      <div className="text-xs text-gray-500">{label}</div>
      <div
        className={`mt-1 text-lg font-bold ${danger ? "text-red-600" : "text-gray-900"}`}
      >
        {value}
      </div>
    </div>
  );
}

function ChartCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
      <h3 className="mb-4 text-lg font-semibold text-gray-900">{title}</h3>
      {children}
    </div>
  );
}

function DailyCallsChart({
  data,
}: {
  data: Array<{ date: string; calls: number; success: number }>;
}) {
  const options: ApexOptions = {
    chart: { type: "area", height: 300, toolbar: { show: false } },
    colors: ["#3b82f6", "#10b981"],
    stroke: { curve: "smooth", width: 2 },
    dataLabels: { enabled: false },
    xaxis: {
      categories: data.map((d) => d.date.slice(5)),
      labels: { style: { fontSize: "11px" } },
    },
    yaxis: { labels: { style: { fontSize: "11px" } } },
    legend: { position: "top" },
    grid: { borderColor: "#f3f4f6" },
    tooltip: { y: { formatter: (v: number) => `${v} 次` } },
  };
  const series = [
    { name: "总调用", data: data.map((d) => d.calls) },
    { name: "成功", data: data.map((d) => d.success) },
  ];
  return <ReactApexChart options={options} series={series} type="area" height={300} />;
}

function DailyCostChart({
  data,
}: {
  data: Array<{ date: string; cost: number }>;
}) {
  const options: ApexOptions = {
    chart: { type: "bar", height: 300, toolbar: { show: false } },
    colors: ["#8b5cf6"],
    dataLabels: { enabled: false },
    xaxis: {
      categories: data.map((d) => d.date.slice(5)),
      labels: { style: { fontSize: "11px" } },
    },
    yaxis: {
      labels: {
        style: { fontSize: "11px" },
        formatter: (v: number) => `$${v.toFixed(3)}`,
      },
    },
    grid: { borderColor: "#f3f4f6" },
    tooltip: { y: { formatter: (v: number) => `$${v.toFixed(4)}` } },
  };
  const series = [{ name: "成本", data: data.map((d) => d.cost) }];
  return <ReactApexChart options={options} series={series} type="bar" height={300} />;
}

function DailyTokensChart({
  data,
}: {
  data: Array<{ date: string; tokens: number }>;
}) {
  const options: ApexOptions = {
    chart: { type: "area", height: 300, toolbar: { show: false } },
    colors: ["#f59e0b"],
    stroke: { curve: "smooth", width: 2 },
    dataLabels: { enabled: false },
    xaxis: {
      categories: data.map((d) => d.date.slice(5)),
      labels: { style: { fontSize: "11px" } },
    },
    yaxis: { labels: { style: { fontSize: "11px" } } },
    grid: { borderColor: "#f3f4f6" },
    tooltip: { y: { formatter: (v: number) => v.toLocaleString() } },
  };
  const series = [{ name: "Token", data: data.map((d) => d.tokens) }];
  return <ReactApexChart options={options} series={series} type="area" height={300} />;
}

function StatusPieChart({
  data,
}: {
  data: Array<{ status: string; label: string; count: number; color: string }>;
}) {
  const options: ApexOptions = {
    chart: { type: "donut", height: 300 },
    labels: data.map((d) => d.label),
    colors: data.map((d) => d.color),
    legend: { position: "bottom" },
    dataLabels: { enabled: true, formatter: (v: number) => `${v.toFixed(0)}%` },
    tooltip: { y: { formatter: (v: number) => `${v} 次` } },
  };
  const series = data.map((d) => d.count);
  if (series.every((s) => s === 0)) {
    return <div className="py-12 text-center text-gray-500">范围内暂无调用</div>;
  }
  return <ReactApexChart options={options} series={series} type="donut" height={300} />;
}

//#endregion
