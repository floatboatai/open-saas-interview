import {
  Activity,
  CircleDollarSign,
  CircleHelp,
  Gauge,
  TimerReset,
} from "lucide-react";
import type { AdminAiUsageSummary } from "../../../demo-ai-app/ai-usage/adminTypes";
import { formatNumber, formatPercent, formatUsdMicros } from "./formatters";

export function AiUsageSummary({ summary }: { summary: AdminAiUsageSummary }) {
  const metrics = [
    {
      label: "Admitted calls",
      value: formatNumber(summary.totalCalls),
      detail: `${formatNumber(summary.activeCalls)} active`,
      icon: Activity,
      color: "text-blue-600 dark:text-blue-400",
      background: "bg-blue-50 dark:bg-blue-950/40",
    },
    {
      label: "Terminal success",
      value: formatPercent(summary.successRate),
      detail: `${formatNumber(summary.succeededCalls)} succeeded`,
      icon: Gauge,
      color: "text-emerald-600 dark:text-emerald-400",
      background: "bg-emerald-50 dark:bg-emerald-950/40",
    },
    {
      label: "Provider spend",
      value: formatUsdMicros(summary.budgetSpentMicros),
      detail: `${formatNumber(summary.totalTokens)} tokens`,
      icon: CircleDollarSign,
      color: "text-violet-600 dark:text-violet-400",
      background: "bg-violet-50 dark:bg-violet-950/40",
    },
    {
      label: "Reserved spend",
      value: formatUsdMicros(summary.budgetReservedMicros),
      detail: `${formatNumber(summary.budgetUserDays)} budget rows`,
      icon: TimerReset,
      color: "text-cyan-700 dark:text-cyan-400",
      background: "bg-cyan-50 dark:bg-cyan-950/40",
    },
    {
      label: "Unknown outcome",
      value: formatNumber(summary.unknownCalls),
      detail: `${formatNumber(summary.failedCalls)} known failures`,
      icon: CircleHelp,
      color: "text-amber-700 dark:text-amber-400",
      background: "bg-amber-50 dark:bg-amber-950/40",
    },
  ];

  return (
    <section
      aria-label="AI usage summary"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5"
    >
      {metrics.map((metric) => (
        <div
          key={metric.label}
          className="border-border bg-card flex min-h-28 items-start justify-between rounded-md border p-4 shadow-sm"
        >
          <div className="min-w-0">
            <p className="text-muted-foreground text-xs font-medium uppercase">
              {metric.label}
            </p>
            <p className="text-foreground mt-2 truncate text-xl font-semibold">
              {metric.value}
            </p>
            <p className="text-muted-foreground mt-1 text-xs">
              {metric.detail}
            </p>
          </div>
          <div
            className={`${metric.background} ${metric.color} flex size-9 shrink-0 items-center justify-center rounded-md`}
          >
            <metric.icon className="size-4" aria-hidden="true" />
          </div>
        </div>
      ))}
    </section>
  );
}
