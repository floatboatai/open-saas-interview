import { type AuthUser } from "wasp/auth";
import {
  getAiAuditLogs,
  getAiUsageStats,
  useQuery,
} from "wasp/client/operations";
import { useState } from "react";
import { Breadcrumb } from "../../layout/Breadcrumb";
import { DefaultLayout } from "../../layout/DefaultLayout";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../../client/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../client/components/ui/select";

export function AiGuardianDashboardPage({ user }: { user: AuthUser }) {
  const [period, setPeriod] = useState<"today" | "7d" | "30d" | "90d">("7d");

  const { data: stats, isLoading: statsLoading } = useQuery(getAiUsageStats, {
    period,
  });

  const { data: logs, isLoading: logsLoading } = useQuery(getAiAuditLogs, {
    page: 1,
    pageSize: 20,
  });

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="AI Guardian" />
      <div className="flex flex-col gap-6">
        <div className="flex items-center gap-4">
          <span className="text-muted-foreground text-sm">Stats period</span>
          <Select
            value={period}
            onValueChange={(value) =>
              setPeriod(value as "today" | "7d" | "30d" | "90d")
            }
          >
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="today">Today</SelectItem>
              <SelectItem value="7d">Last 7 days</SelectItem>
              <SelectItem value="30d">Last 30 days</SelectItem>
              <SelectItem value="90d">Last 90 days</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {statsLoading ? (
          <p className="text-muted-foreground text-sm">Loading stats...</p>
        ) : stats ? (
          <>
            {stats.truncated && (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-700">
                Stats truncated: showing {stats.totalCalls} of{" "}
                {stats.totalMatchingRecords} matching records.
              </p>
            )}
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <StatCard label="Total calls" value={stats.totalCalls} />
              <StatCard label="Success" value={stats.successCalls} />
              <StatCard label="Rate limited" value={stats.rateLimitedCalls} />
              <StatCard label="Quota exceeded" value={stats.quotaExceededCalls} />
              <StatCard
                label="Concurrency lock"
                value={stats.concurrencyLockCalls}
              />
              <StatCard label="Errors" value={stats.errorCalls} />
              <StatCard label="Tokens used" value={stats.totalTokensUsed} />
              <StatCard
                label="Est. cost (USD)"
                value={stats.estimatedCostUsd.toFixed(4)}
              />
            </div>
          </>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Recent audit logs</CardTitle>
          </CardHeader>
          <CardContent>
            {logsLoading ? (
              <p className="text-muted-foreground text-sm">Loading logs...</p>
            ) : logs && logs.data.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b">
                      <th className="py-2 pr-4">Time</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 pr-4">Action</th>
                      <th className="py-2 pr-4">Tokens</th>
                      <th className="py-2 pr-4">Duration</th>
                      <th className="py-2 pr-4">Trace</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.data.map((log) => (
                      <tr key={log.id} className="border-b border-border/50">
                        <td className="py-2 pr-4 whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2 pr-4">{log.status}</td>
                        <td className="py-2 pr-4">{log.action}</td>
                        <td className="py-2 pr-4">{log.totalTokens}</td>
                        <td className="py-2 pr-4">{log.durationMs}ms</td>
                        <td className="py-2 pr-4 font-mono text-xs">
                          {log.traceId.slice(0, 16)}…
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">No audit logs yet.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </DefaultLayout>
  );
}

function StatCard({
  label,
  value,
}: {
  label: string;
  value: number | string;
}) {
  return (
    <Card>
      <CardContent className="pt-6">
        <p className="text-muted-foreground text-xs uppercase tracking-wide">
          {label}
        </p>
        <p className="text-foreground mt-1 text-2xl font-semibold">{value}</p>
      </CardContent>
    </Card>
  );
}
