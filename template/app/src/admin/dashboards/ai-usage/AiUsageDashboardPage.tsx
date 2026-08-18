import { Coins, Gauge, Hash, ListChecks, TriangleAlert } from "lucide-react";
import { type AuthUser } from "wasp/auth";
import { getAiUsageStats, useQuery } from "wasp/client/operations";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../../client/components/ui/card";
import { cn } from "../../../client/utils";
import { Breadcrumb } from "../../layout/Breadcrumb";
import { DefaultLayout } from "../../layout/DefaultLayout";
import { LoadingSpinner } from "../../layout/LoadingSpinner";

function formatCost(usd: number): string {
  return `$${usd.toFixed(4)}`;
}

function formatTokens(value: number): string {
  return value.toLocaleString();
}

function StatCard({
  title,
  value,
  icon,
  hint,
}: {
  title: string;
  value: string;
  icon: React.ReactNode;
  hint?: string;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle className="text-muted-foreground text-sm font-medium">
          {title}
        </CardTitle>
        <div className="bg-muted flex h-9 w-9 items-center justify-center rounded-full">
          {icon}
        </div>
      </CardHeader>
      <CardContent>
        <div className="text-foreground text-title-md font-bold">{value}</div>
        {hint && <p className="text-muted-foreground mt-1 text-xs">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export function AiUsageDashboardPage({ user }: { user: AuthUser }) {
  const { data: stats, isLoading } = useQuery(getAiUsageStats);

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="AI Usage" />

      <div className="flex flex-col gap-6">
        {isLoading && <LoadingSpinner />}

        {!isLoading && !stats && (
          <div className="bg-card rounded-lg p-8 text-center shadow-lg">
            <p className="text-foreground text-2xl font-bold">
              No AI usage recorded yet
            </p>
            <p className="text-muted-foreground mt-2 text-sm">
              AI calls will show up here once users start generating schedules.
            </p>
          </div>
        )}

        {stats && (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              <StatCard
                title="Total Calls"
                value={stats.totals.totalCalls.toLocaleString()}
                icon={<Gauge className="size-5" />}
              />
              <StatCard
                title="Estimated Cost"
                value={formatCost(stats.totals.totalEstimatedCostUsd)}
                icon={<Coins className="size-5" />}
                hint="Based on OpenAI list prices"
              />
              <StatCard
                title="Tokens (in / out)"
                value={`${formatTokens(stats.totals.totalPromptTokens)} / ${formatTokens(stats.totals.totalCompletionTokens)}`}
                icon={<Hash className="size-5" />}
              />
              <StatCard
                title="Success / Failed"
                value={`${stats.totals.successfulCalls} / ${stats.totals.failedCalls}`}
                icon={<ListChecks className="size-5" />}
              />
            </div>

            <div className="grid grid-cols-12 gap-4 md:gap-6">
              <Card className="col-span-12 xl:col-span-4">
                <CardHeader>
                  <CardTitle>Calls by model</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {stats.callsByModel.length === 0 && (
                    <p className="text-muted-foreground text-sm">
                      No calls recorded.
                    </p>
                  )}
                  {stats.callsByModel.map((row) => (
                    <div
                      key={row.model}
                      className="flex items-center justify-between"
                    >
                      <div>
                        <p className="text-foreground text-sm font-medium">
                          {row.model}
                        </p>
                        <p className="text-muted-foreground text-xs">
                          {row.count} calls
                        </p>
                      </div>
                      <p className="text-foreground text-sm font-semibold">
                        {formatCost(row.estimatedCostUsd)}
                      </p>
                    </div>
                  ))}
                </CardContent>
              </Card>

              <Card className="col-span-12 xl:col-span-8">
                <CardHeader>
                  <CardTitle>Recent calls</CardTitle>
                </CardHeader>
                <CardContent className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="text-muted-foreground border-b text-xs uppercase">
                        <th className="py-2 pr-4 font-medium">Time</th>
                        <th className="py-2 pr-4 font-medium">User</th>
                        <th className="py-2 pr-4 font-medium">Model</th>
                        <th className="py-2 pr-4 font-medium">Status</th>
                        <th className="py-2 pr-4 font-medium">Cost</th>
                        <th className="py-2 font-medium">Latency</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.recentLogs.map((log) => (
                        <tr key={log.id} className="border-b">
                          <td className="text-muted-foreground py-2 pr-4">
                            {new Date(log.createdAt).toLocaleString()}
                          </td>
                          <td className="py-2 pr-4">{log.userEmail ?? "—"}</td>
                          <td className="py-2 pr-4">{log.model}</td>
                          <td className="py-2 pr-4">
                            <span
                              title={log.errorMessage ?? undefined}
                              className={cn(
                                "rounded-full px-2 py-0.5 text-xs font-medium",
                                {
                                  "bg-success/10 text-success":
                                    log.status === "success",
                                  "bg-destructive/10 text-destructive":
                                    log.status === "error",
                                  "bg-muted text-muted-foreground":
                                    log.status === "pending",
                                },
                              )}
                            >
                              {log.status}
                            </span>
                          </td>
                          <td className="py-2 pr-4">
                            {log.estimatedCostUsd !== null
                              ? formatCost(log.estimatedCostUsd)
                              : "—"}
                          </td>
                          <td className="py-2">
                            {log.latencyMs !== null
                              ? `${log.latencyMs} ms`
                              : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {stats.recentLogs.some((log) => log.status === "error") && (
                    <div className="text-muted-foreground mt-3 flex items-center gap-1.5 text-xs">
                      <TriangleAlert className="size-3.5" />
                      Hover over the status column for error details.
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </>
        )}
      </div>
    </DefaultLayout>
  );
}
