import { useMemo, useState } from "react";
import { ApexOptions } from "apexcharts";
import ReactApexChart from "react-apexcharts";
import { type AuthUser } from "wasp/auth";
import { getAiUsageStats, useQuery } from "wasp/client/operations";
import { DefaultLayout } from "../../layout/DefaultLayout";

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

const STATUS_COLORS: Record<string, string> = {
  success: "bg-green-100 text-green-800",
  rate_limited: "bg-yellow-100 text-yellow-800",
  concurrency_blocked: "bg-orange-100 text-orange-800",
  failed: "bg-red-100 text-red-800",
};

const STATUS_LABELS: Record<string, string> = {
  success: "成功",
  rate_limited: "限流",
  concurrency_blocked: "并发拦截",
  failed: "失败",
};

export function AiUsageDashboardPage({ user }: { user: AuthUser }) {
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

  const { data: stats, isLoading, error } = useQuery(getAiUsageStats, {
    ...queryArgs,
  });

  const handlePresetChange = (p: RangePreset) => {
    setPreset(p);
    setPage(1);
    if (p !== "custom") {
      const { start: s, end: e } = getDatesForPreset(p);
      setCustomStart(s);
      setCustomEnd(e);
    }
  };

  if (isLoading && !stats) {
    return (
      <DefaultLayout user={user}>
        <div className="flex h-full items-center justify-center">
          <div className="text-gray-500">加载中...</div>
        </div>
      </DefaultLayout>
    );
  }

  if (error) {
    return (
      <DefaultLayout user={user}>
        <div className="flex h-full items-center justify-center">
          <div className="text-red-500">加载失败：{error.message}</div>
        </div>
      </DefaultLayout>
    );
  }

  if (!stats) {
    return (
      <DefaultLayout user={user}>
        <div className="flex h-full items-center justify-center">
          <div className="text-gray-500">暂无数据</div>
        </div>
      </DefaultLayout>
    );
  }

  const successRate =
    stats.rangeTotalCalls > 0
      ? ((stats.rangeSuccessCalls / stats.rangeTotalCalls) * 100).toFixed(1)
      : "0.0";

  return (
    <DefaultLayout user={user}>
      <div className="space-y-6">
        {/* 页面标题 */}
        <div>
          <h1 className="text-3xl font-bold text-gray-900">AI 用量监控中心</h1>
          <p className="mt-1 text-gray-600">
            平台 AI 调用全景监控 · 实时更新
          </p>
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
                  onClick={() => {
                    setPreset("custom");
                    setPage(1);
                  }}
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

        {/* 平台总览卡片 */}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
          <StatCard title="总用户数" value={stats.totalUsers.toLocaleString()} icon="👥" />
          <StatCard title="今日活跃用户" value={stats.activeUsersToday.toLocaleString()} icon="🔥" />
          <StatCard
            title="范围内总调用"
            value={stats.rangeTotalCalls.toLocaleString()}
            icon="📞"
          />
          <StatCard
            title="范围内总成本"
            value={`$${stats.rangeTotalCost.toFixed(4)}`}
            icon="💰"
          />
          <StatCard
            title="人均成本"
            value={`$${stats.rangeAvgCostPerUser.toFixed(2)}`}
            icon="📊"
          />
          <StatCard
            title="成功率"
            value={`${successRate}%`}
            icon="✅"
          />
        </div>

        {/* 异常监控卡片 */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <AlertCard
            title="被限流次数"
            value={stats.rateLimitedCount}
            subtitle="触发速率限制的用户请求"
            color="yellow"
          />
          <AlertCard
            title="并发拦截次数"
            value={stats.concurrencyBlockedCount}
            subtitle="同时发起多个请求被拦截"
            color="orange"
          />
          <AlertCard
            title="异常调用次数"
            value={stats.anomalyCount}
            subtitle="Token 数异常或模式异常"
            color="red"
          />
        </div>

        {/* 图表：调用趋势与成本 */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <ChartCard title="每日调用次数趋势">
            <DailyCallsChart data={stats.dailyTrend} />
          </ChartCard>
          <ChartCard title="每日成本趋势（USD）">
            <DailyCostChart data={stats.dailyTrend} />
          </ChartCard>
        </div>

        {/* 图表：Token 与状态分布 */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <ChartCard title="每日 Token 消耗">
            <DailyTokensChart data={stats.dailyTrend} />
          </ChartCard>
          <ChartCard title="调用状态分布">
            <StatusPieChart data={stats.statusBreakdown} />
          </ChartCard>
        </div>

        {/* 模型分类统计 */}
        <ModelBreakdownTable models={stats.modelBreakdown} />

        {/* 用户排行 */}
        <TopUsersTable users={stats.topUsers} />

        {/* 最近调用记录 */}
        <RecentCallsTable
          calls={stats.recentCalls}
          page={stats.page}
          totalPages={stats.totalPages}
          totalCalls={stats.rangeTotalCalls}
          onPageChange={setPage}
        />
      </div>
    </DefaultLayout>
  );
}

//#region 组件

function StatCard({
  title,
  value,
  icon,
}: {
  title: string;
  value: string;
  icon: string;
}) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
      <div className="mb-2 text-2xl">{icon}</div>
      <div className="text-sm text-gray-600">{title}</div>
      <div className="mt-1 text-2xl font-bold text-gray-900">{value}</div>
    </div>
  );
}

function AlertCard({
  title,
  value,
  subtitle,
  color,
}: {
  title: string;
  value: number;
  subtitle: string;
  color: "yellow" | "orange" | "red";
}) {
  const colorMap = {
    yellow: "border-yellow-200 bg-yellow-50 text-yellow-900 text-yellow-600",
    orange: "border-orange-200 bg-orange-50 text-orange-900 text-orange-600",
    red: "border-red-200 bg-red-50 text-red-900 text-red-600",
  };
  const [border, bg, valueColor, subtitleColor] = colorMap[color].split(" ");
  return (
    <div className={`rounded-lg border p-4 ${border} ${bg}`}>
      <div className={`text-sm ${subtitleColor}`}>{title}</div>
      <div className={`mt-1 text-2xl font-bold ${valueColor}`}>{value}</div>
      <div className={`mt-1 text-xs ${subtitleColor}`}>{subtitle}</div>
    </div>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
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
  data: Array<{ date: string; calls: number; success: number; failed: number }>;
}) {
  const options: ApexOptions = {
    chart: { type: "area", height: 300, toolbar: { show: false } },
    colors: ["#3b82f6", "#10b981", "#ef4444"],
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
    { name: "失败", data: data.map((d) => d.failed) },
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

function ModelBreakdownTable({
  models,
}: {
  models: Array<{
    modelId: string;
    modelName: string;
    provider: string;
    isThirdParty: boolean;
    callCount: number;
    totalCost: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalTokens: number;
    avgLatency: number;
    successRate: number;
  }>;
}) {
  if (!models || models.length === 0) {
    return (
      <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-xl font-semibold text-gray-900">模型分类统计</h2>
        <div className="py-8 text-center text-gray-500">暂无模型数据</div>
      </div>
    );
  }

  const totalCalls = models.reduce((sum, m) => sum + m.callCount, 0);
  const totalCost = models.reduce((sum, m) => sum + m.totalCost, 0);

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-semibold text-gray-900">模型分类统计</h2>
        <div className="text-sm text-gray-600">
          共 {models.length} 个模型 · 总调用 {totalCalls.toLocaleString()} 次 · 总成本 $
          {totalCost.toFixed(2)}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="px-4 py-3 text-left font-medium text-gray-600">模型名称</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">提供商</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">类型</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">调用次数</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">占比</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">总成本</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">输入 Token</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">输出 Token</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">总 Token</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">平均延迟</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">成功率</th>
            </tr>
          </thead>
          <tbody>
            {models.map((model) => (
              <tr
                key={model.modelId}
                className="border-b border-gray-100 hover:bg-gray-50"
              >
                <td className="px-4 py-3 font-medium text-gray-900">{model.modelName}</td>
                <td className="px-4 py-3 text-gray-600">{model.provider}</td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded px-2 py-1 text-xs ${
                      model.isThirdParty
                        ? "bg-blue-100 text-blue-800"
                        : "bg-green-100 text-green-800"
                    }`}
                  >
                    {model.isThirdParty ? "第三方" : "自有"}
                  </span>
                </td>
                <td className="px-4 py-3 text-right text-gray-900">
                  {model.callCount.toLocaleString()}
                </td>
                <td className="px-4 py-3 text-right text-gray-600">
                  {totalCalls > 0 ? ((model.callCount / totalCalls) * 100).toFixed(1) : 0}%
                </td>
                <td className="px-4 py-3 text-right text-gray-900">
                  ${model.totalCost.toFixed(4)}
                </td>
                <td className="px-4 py-3 text-right text-gray-600">
                  {model.totalInputTokens.toLocaleString()}
                </td>
                <td className="px-4 py-3 text-right text-gray-600">
                  {model.totalOutputTokens.toLocaleString()}
                </td>
                <td className="px-4 py-3 text-right text-gray-600">
                  {model.totalTokens.toLocaleString()}
                </td>
                <td className="px-4 py-3 text-right text-gray-600">{model.avgLatency}ms</td>
                <td className="px-4 py-3 text-right">
                  <span
                    className={`rounded px-2 py-1 text-xs ${
                      model.successRate >= 95
                        ? "bg-green-100 text-green-800"
                        : model.successRate >= 80
                          ? "bg-yellow-100 text-yellow-800"
                          : "bg-red-100 text-red-800"
                    }`}
                  >
                    {model.successRate.toFixed(1)}%
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TopUsersTable({
  users,
}: {
  users: Array<{
    userId: string;
    email: string;
    username: string;
    callCount: number;
    totalCost: number;
    totalTokens: number;
    avgCostPerCall: number;
  }>;
}) {
  if (!users || users.length === 0) {
    return (
      <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-xl font-semibold text-gray-900">用户排行 Top 10</h2>
        <div className="py-8 text-center text-gray-500">暂无用户数据</div>
      </div>
    );
  }

  const maxCalls = Math.max(...users.map((u) => u.callCount));

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-semibold text-gray-900">用户排行 Top 10</h2>
        <div className="text-sm text-gray-600">按调用次数排序</div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="px-4 py-3 text-left font-medium text-gray-600">排名</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">用户</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">邮箱</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">调用量</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">调用次数</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">总 Token</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">总成本</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">单次均成本</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u, index) => (
              <tr key={u.userId} className="border-b border-gray-100 hover:bg-gray-50">
                <td className="px-4 py-3">
                  <span
                    className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                      index === 0
                        ? "bg-yellow-100 text-yellow-800"
                        : index === 1
                          ? "bg-gray-100 text-gray-800"
                          : index === 2
                            ? "bg-orange-100 text-orange-800"
                            : "bg-gray-50 text-gray-600"
                    }`}
                  >
                    {index + 1}
                  </span>
                </td>
                <td className="px-4 py-3 text-gray-900">{u.username}</td>
                <td className="px-4 py-3 text-gray-600">{u.email}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-24 overflow-hidden rounded-full bg-gray-100">
                      <div
                        className="h-2 rounded-full bg-blue-500"
                        style={{
                          width: `${maxCalls > 0 ? (u.callCount / maxCalls) * 100 : 0}%`,
                        }}
                      />
                    </div>
                    <span className="text-xs text-gray-500">
                      {maxCalls > 0 ? ((u.callCount / maxCalls) * 100).toFixed(0) : 0}%
                    </span>
                  </div>
                </td>
                <td className="px-4 py-3 text-right font-medium text-gray-900">
                  {u.callCount.toLocaleString()}
                </td>
                <td className="px-4 py-3 text-right text-gray-600">
                  {u.totalTokens.toLocaleString()}
                </td>
                <td className="px-4 py-3 text-right text-gray-900">
                  ${u.totalCost.toFixed(2)}
                </td>
                <td className="px-4 py-3 text-right text-gray-600">
                  ${u.avgCostPerCall.toFixed(4)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RecentCallsTable({
  calls,
  page,
  totalPages,
  totalCalls,
  onPageChange,
}: {
  calls: Array<{
    id: string;
    createdAt: Date;
    userEmail: string;
    userName: string;
    modelName: string;
    provider: string;
    action: string;
    status: string;
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
    costUsd: number | null;
    latencyMs: number | null;
    errorMessage: string | null;
    isAnomaly: boolean;
    taskDescription: string | null;
  }>;
  page: number;
  totalPages: number;
  totalCalls: number;
  onPageChange: (page: number) => void;
}) {
  if (!calls || calls.length === 0) {
    return (
      <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-xl font-semibold text-gray-900">最近调用记录</h2>
        <div className="py-8 text-center text-gray-500">范围内暂无调用记录</div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-semibold text-gray-900">调用记录</h2>
        <span className="text-sm text-gray-500">
          第 {page} / {totalPages} 页 · 共 {totalCalls.toLocaleString()} 条
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200">
              <th className="px-4 py-3 text-left font-medium text-gray-600">时间</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">用户</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">模型</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">动作</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">状态</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">输入</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">输出</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">总 Token</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">成本</th>
              <th className="px-4 py-3 text-right font-medium text-gray-600">延迟</th>
              <th className="px-4 py-3 text-center font-medium text-gray-600">备注</th>
            </tr>
          </thead>
          <tbody>
            {calls.map((call) => (
              <tr
                key={call.id}
                className={`border-b border-gray-100 hover:bg-gray-50 ${
                  call.isAnomaly ? "bg-red-50" : ""
                }`}
              >
                <td className="whitespace-nowrap px-4 py-3 text-gray-900">
                  {new Date(call.createdAt).toLocaleString("zh-CN")}
                </td>
                <td className="px-4 py-3">
                  <div className="text-gray-900">{call.userName}</div>
                  <div className="text-xs text-gray-500">{call.userEmail}</div>
                </td>
                <td className="px-4 py-3">
                  <div className="text-gray-900">{call.modelName}</div>
                  <div className="text-xs text-gray-500">{call.provider}</div>
                </td>
                <td className="px-4 py-3 text-gray-600">{call.action}</td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded px-2 py-1 text-xs ${
                      STATUS_COLORS[call.status] ?? "bg-gray-100 text-gray-800"
                    }`}
                  >
                    {STATUS_LABELS[call.status] ?? call.status}
                  </span>
                </td>
                <td className="px-4 py-3 text-right text-gray-600">
                  {call.inputTokens?.toLocaleString() ?? "-"}
                </td>
                <td className="px-4 py-3 text-right text-gray-600">
                  {call.outputTokens?.toLocaleString() ?? "-"}
                </td>
                <td className="px-4 py-3 text-right font-medium text-gray-900">
                  {call.totalTokens?.toLocaleString() ?? "-"}
                </td>
                <td className="px-4 py-3 text-right text-gray-900">
                  {call.costUsd != null ? `$${call.costUsd.toFixed(4)}` : "-"}
                </td>
                <td className="px-4 py-3 text-right text-gray-600">
                  {call.latencyMs ?? "-"}ms
                </td>
                <td className="max-w-[200px] truncate px-4 py-3 text-center text-xs">
                  {call.isAnomaly ? (
                    <span className="text-red-600" title={call.errorMessage ?? ""}>
                      ⚠ 异常
                    </span>
                  ) : call.errorMessage ? (
                    <span className="text-gray-500" title={call.errorMessage}>
                      {call.errorMessage}
                    </span>
                  ) : call.taskDescription ? (
                    <span className="text-gray-400" title={call.taskDescription}>
                      {call.taskDescription}
                    </span>
                  ) : (
                    <span className="text-gray-400">-</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 分页 */}
      {totalPages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-2">
          <button
            onClick={() => onPageChange(Math.max(1, page - 1))}
            disabled={page <= 1}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-50"
          >
            上一页
          </button>
          <span className="text-sm text-gray-600">
            {page} / {totalPages}
          </span>
          <button
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
            disabled={page >= totalPages}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm disabled:opacity-50"
          >
            下一页
          </button>
        </div>
      )}
    </div>
  );
}

//#endregion
