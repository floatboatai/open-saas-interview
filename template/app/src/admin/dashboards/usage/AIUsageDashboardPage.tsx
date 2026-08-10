import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import {
  getAIUsageLogs,
  getAIUsageStats,
  useQuery,
} from "wasp/client/operations";
import { cn } from "../../../client/utils";
import { DefaultLayout } from "../../layout/DefaultLayout";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../../client/components/ui/card";
import { Button } from "../../../client/components/ui/button";
import {
  AlertTriangle,
  BarChart3,
  DollarSign,
  Hash,
  RefreshCw,
  ShieldAlert,
  Users,
  Zap,
} from "lucide-react";

export function AIUsageDashboardPage({ user }: { user: AuthUser }) {
  const [page, setPage] = useState(1);
  const {
    data: stats,
    isLoading: statsLoading,
    error: statsError,
  } = useQuery(getAIUsageStats);
  const {
    data: logDataRaw,
    isLoading: logsLoading,
    error: logsError,
  } = useQuery(getAIUsageLogs, { page, pageSize: 15 });

  // Cast to usable types — Wasp SuperJSON uses Record<string, unknown>
  const logData = logDataRaw as { logs: Record<string, unknown>[]; total: number } | undefined;
  const totalCalls = (stats?.totalCalls as number) ?? 0;
  const rateLimited = (stats?.rateLimited as number) ?? 0;
  const errors = (stats?.errors as number) ?? 0;
  const estimatedCost = (stats?.estimatedCost as number) ?? 0;
  const activeUsers = (stats?.activeUsers as number) ?? 0;
  const totalTokens = (stats?.totalTokens as number) ?? 0;

  const totalPages = logData ? Math.ceil(logData.total / 15) : 0;

  if (statsError || logsError) {
    return (
      <DefaultLayout user={user}>
        <div className="flex h-full items-center justify-center">
          <div className="bg-card rounded-lg p-8 shadow-lg">
            <p className="text-2xl font-bold text-red-500">Error</p>
            <p className="text-muted-foreground mt-2 text-sm">
              {statsError?.message ||
                logsError?.message ||
                "Something went wrong while fetching AI usage data."}
            </p>
          </div>
        </div>
      </DefaultLayout>
    );
  }

  return (
    <DefaultLayout user={user}>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-foreground text-2xl font-bold tracking-tight">
              AI Usage Dashboard
            </h2>
            <p className="text-muted-foreground mt-1 text-sm">
              Monitor AI API calls, costs, and rate limiting
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage((p) => p)}
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            Refresh
          </Button>
        </div>

        {/* Stats Cards */}
        <div
          className={cn(
            "grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6 xl:grid-cols-4",
            { "opacity-25": statsLoading },
          )}
        >
          <StatCard
            title="Total Calls Today"
            value={totalCalls}
            icon={<Zap className="h-5 w-5 text-yellow-500" />}
            subtitle="AI API requests"
          />
          <StatCard
            title="Rate Limited"
            value={rateLimited}
            icon={<ShieldAlert className="h-5 w-5 text-red-500" />}
            subtitle={`${((rateLimited / Math.max(totalCalls, 1)) * 100).toFixed(1)}% of total`}
          />
          <StatCard
            title="Est. Cost Today"
            value={`$${estimatedCost.toFixed(4)}`}
            icon={<DollarSign className="h-5 w-5 text-green-500" />}
            subtitle={`${totalTokens.toLocaleString()} tokens`}
          />
          <StatCard
            title="Active Users"
            value={activeUsers}
            icon={<Users className="h-5 w-5 text-blue-500" />}
            subtitle="unique today"
          />
        </div>

        {/* Bar Chart */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 className="h-5 w-5" />
              Usage Overview
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Success</span>
                <span className="font-medium">{totalCalls - rateLimited - errors}</span>
              </div>
              <BarRow
                label="Success"
                value={totalCalls - rateLimited - errors}
                max={Math.max(totalCalls, 1)}
                color="bg-green-500"
              />
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Rate Limited</span>
                <span className="font-medium">{rateLimited}</span>
              </div>
              <BarRow
                label="Rate Limited"
                value={rateLimited}
                max={Math.max(totalCalls, 1)}
                color="bg-red-500"
              />
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Errors</span>
                <span className="font-medium">{errors}</span>
              </div>
              <BarRow
                label="Errors"
                value={errors}
                max={Math.max(totalCalls, 1)}
                color="bg-orange-500"
              />
            </div>
          </CardContent>
        </Card>

        {/* Recent Calls Table */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Hash className="h-5 w-5" />
              Recent AI Calls
            </CardTitle>
          </CardHeader>
          <CardContent>
            {logsLoading ? (
              <p className="text-muted-foreground text-center text-sm">Loading...</p>
            ) : logData && logData.logs.length > 0 ? (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="text-muted-foreground border-b text-xs uppercase">
                        <th className="px-3 py-2">Time</th>
                        <th className="px-3 py-2">User</th>
                        <th className="px-3 py-2">Operation</th>
                        <th className="px-3 py-2">Model</th>
                        <th className="px-3 py-2 text-right">Tokens</th>
                        <th className="px-3 py-2 text-right">Cost</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {logData.logs.map((log) => {
                        const totalLogTokens = (Number(log.promptTokens) || 0) + (Number(log.completionTokens) || 0);
                        const cost = Number(log.estimatedCost) || 0;
                        return (
                          <tr
                            key={log.id as string}
                            className="hover:bg-muted/50 border-b transition-colors"
                          >
                            <td className="px-3 py-2 whitespace-nowrap text-xs">
                              {new Date(log.createdAt as string).toLocaleTimeString()}
                            </td>
                            <td className="px-3 py-2 text-xs">
                              {(log.userEmail as string) || "—"}
                            </td>
                            <td className="px-3 py-2 text-xs">{log.operation as string}</td>
                            <td className="px-3 py-2 text-xs">
                              {(log.model as string) || "—"}
                            </td>
                            <td className="px-3 py-2 text-right text-xs">{totalLogTokens}</td>
                            <td className="px-3 py-2 text-right text-xs">
                              {cost > 0 ? `$${cost.toFixed(6)}` : "—"}
                            </td>
                            <td className="px-3 py-2 text-xs">
                              <StatusBadge status={log.status as string} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="mt-4 flex items-center justify-between">
                  <p className="text-muted-foreground text-xs">
                    Showing {logData.logs.length} of {logData.total} entries
                  </p>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <span className="flex items-center text-sm">
                      Page {page} of {totalPages || 1}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-muted-foreground text-center text-sm">
                No AI calls recorded yet.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </DefaultLayout>
  );
}

function StatCard({
  title,
  value,
  icon,
  subtitle,
}: {
  title: string;
  value: number | string;
  icon: React.ReactNode;
  subtitle: string;
}) {
  return (
    <Card>
      <CardContent className="p-6">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground text-sm font-medium">
            {title}
          </span>
          {icon}
        </div>
        <div className="mt-3">
          <span className="text-foreground text-3xl font-bold">
            {typeof value === "number" ? value.toLocaleString() : value}
          </span>
        </div>
        <p className="text-muted-foreground mt-1 text-xs">{subtitle}</p>
      </CardContent>
    </Card>
  );
}

function BarRow({
  label: _label,
  value,
  max,
  color,
}: {
  label: string;
  value: number;
  max: number;
  color: string;
}) {
  const pct = max > 0 ? (value / max) * 100 : 0;
  return (
    <div className="bg-muted h-3 w-full rounded-full overflow-hidden">
      <div
        className={cn("h-full rounded-full transition-all", color)}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    success:
      "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400",
    rate_limited:
      "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400",
    error:
      "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400",
  };
  const labels: Record<string, string> = {
    success: "Success",
    rate_limited: "Limited",
    error: "Error",
  };
  return (
    <span
      className={cn(
        "inline-block rounded-full px-2 py-0.5 text-xs font-medium",
        styles[status] || "bg-gray-100 text-gray-800",
      )}
    >
      {labels[status] || status}
    </span>
  );
}
