import { type ApexOptions } from "apexcharts";
import { type AuthUser } from "wasp/auth";
import { getAiUsage, useQuery } from "wasp/client/operations";

import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Coins,
  Gauge,
  Loader2,
  Wallet,
} from "lucide-react";
import ReactApexChart from "react-apexcharts";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Progress } from "../client/components/ui/progress";
import { PageShell } from "./components";

const AGENT_LABELS: Record<string, string> = {
  write: "Write agent",
  seo: "SEO agent",
  review: "Review agent",
};

// Compact ¥ formatter: money is tiny per call, so keep 4 decimals.
const yuan = (n: number) => `¥${n.toFixed(4)}`;
const compact = (n: number) =>
  n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);

export function AiUsagePage({ user }: { user: AuthUser }) {
  const { data, isLoading } = useQuery(getAiUsage);

  return (
    <PageShell
      title="AI Usage"
      subtitle={
        user.isAdmin
          ? "AI cost & abuse controls across all users for the last 24 hours."
          : "Your AI cost & abuse controls for the last 24 hours."
      }
    >
      {isLoading || !data ? (
        <div className="text-muted-foreground flex items-center gap-2 py-20">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading usage…
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          {/* Rate-limit window */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Gauge className="h-4 w-4" /> Rate limit (current hour)
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-end justify-between">
                <span className="text-foreground text-3xl font-bold">
                  {data.windowUsage}
                  <span className="text-muted-foreground text-base font-normal">
                    {" "}
                    / {data.windowLimit}
                  </span>
                </span>
                <span className="text-muted-foreground text-sm">
                  AI calls this window
                </span>
              </div>
              <Progress
                value={Math.min(
                  100,
                  (data.windowUsage / data.windowLimit) * 100,
                )}
              />
              <p className="text-muted-foreground text-xs">
                The fixed-window limiter caps each user at {data.windowLimit}{" "}
                AI calls per hour. Concurrency-safe via an atomic counter.
              </p>
            </CardContent>
          </Card>

          {/* Stat grid */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard
              icon={<Wallet className="h-5 w-5" />}
              label="Balance (¥)"
              value={yuan(data.balanceYuan)}
            />
            <StatCard
              icon={<Activity className="h-5 w-5" />}
              label="Calls (24h)"
              value={String(data.totalCalls)}
            />
            <StatCard
              icon={<Coins className="h-5 w-5" />}
              label="Spend (24h)"
              value={yuan(data.totalCostYuan)}
            />
            <StatCard
              icon={<AlertCircle className="h-5 w-5" />}
              label="Errors (24h)"
              value={String(data.errorCount)}
            />
          </div>

          {/* Usage-over-time charts */}
          <div className="grid gap-6 lg:grid-cols-2">
            <ChartCard
              title="Tokens per hour (24h)"
              series={[
                { name: "Tokens", data: data.series.map((p) => p.tokens) },
              ]}
              categories={data.series.map((p) => p.label)}
              color="#3C50E0"
              yFormatter={compact}
            />
            <ChartCard
              title="Spend per hour (¥, 24h)"
              series={[{ name: "Cost", data: data.series.map((p) => p.cost) }]}
              categories={data.series.map((p) => p.label)}
              color="#10B981"
              yFormatter={(n) => `¥${n.toFixed(3)}`}
            />
          </div>

          {/* Token breakdown */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Token usage (24h)</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <TokenStat label="Input" value={data.promptTokens} />
              <TokenStat
                label="Input (cached)"
                value={data.cachedInputTokens}
              />
              <TokenStat label="Output" value={data.completionTokens} />
              <TokenStat
                label="Total"
                value={data.promptTokens + data.completionTokens}
              />
            </CardContent>
          </Card>

          {/* Success/error + per-agent breakdown */}
          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Outcomes (24h)</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <Row
                  icon={<CheckCircle2 className="text-success h-4 w-4" />}
                  label="Succeeded"
                  value={data.okCount}
                />
                <Row
                  icon={<AlertCircle className="h-4 w-4 text-red-500" />}
                  label="Failed"
                  value={data.errorCount}
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Calls by agent (24h)</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {Object.keys(data.byAgent).length === 0 ? (
                  <p className="text-muted-foreground text-sm">
                    No AI calls yet.
                  </p>
                ) : (
                  Object.entries(data.byAgent).map(([agent, count]) => (
                    <Row
                      key={agent}
                      label={AGENT_LABELS[agent] ?? agent}
                      value={count}
                    />
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </PageShell>
  );
}

function ChartCard({
  title,
  series,
  categories,
  color,
  yFormatter,
}: {
  title: string;
  series: { name: string; data: number[] }[];
  categories: string[];
  color: string;
  yFormatter: (n: number) => string;
}) {
  const options: ApexOptions = {
    chart: {
      fontFamily: "system-ui, sans-serif",
      type: "area",
      height: 240,
      toolbar: { show: false },
      sparkline: { enabled: false },
    },
    colors: [color],
    dataLabels: { enabled: false },
    stroke: { width: 2, curve: "smooth" },
    fill: {
      type: "gradient",
      gradient: { opacityFrom: 0.35, opacityTo: 0.02 },
    },
    grid: { borderColor: "rgba(148,163,184,0.15)", strokeDashArray: 4 },
    xaxis: {
      categories,
      // 24 hourly labels would crowd the axis; show every 4th.
      labels: {
        rotate: 0,
        style: { colors: "#94a3b8", fontSize: "11px" },
        formatter: (v: string, _o, i) =>
          typeof i === "number" && i % 4 === 0 ? v : "",
      },
      axisBorder: { show: false },
      axisTicks: { show: false },
      tooltip: { enabled: false },
    },
    yaxis: {
      min: 0,
      labels: {
        style: { colors: "#94a3b8", fontSize: "11px" },
        formatter: (v: number) => yFormatter(v),
      },
    },
    tooltip: { y: { formatter: (v: number) => yFormatter(v) } },
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <ReactApexChart
          options={options}
          series={series}
          type="area"
          height={240}
        />
      </CardContent>
    </Card>
  );
}

function StatCard({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <Card>
      <CardContent className="flex items-center gap-4 p-5">
        <div className="bg-primary/10 text-primary flex h-11 w-11 items-center justify-center rounded-lg">
          {icon}
        </div>
        <div>
          <p className="text-foreground text-xl font-bold">{value}</p>
          <p className="text-muted-foreground text-xs">{label}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function TokenStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="bg-muted/40 rounded-lg p-4">
      <p className="text-foreground text-lg font-bold">
        {value.toLocaleString()}
      </p>
      <p className="text-muted-foreground text-xs">{label}</p>
    </div>
  );
}

function Row({
  icon,
  label,
  value,
}: {
  icon?: React.ReactNode;
  label: string;
  value: number;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground flex items-center gap-2 text-sm">
        {icon}
        {label}
      </span>
      <span className="text-foreground font-semibold">{value}</span>
    </div>
  );
}
