import { Ban, Coins, Copy, Zap } from "lucide-react";
import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import {
  getAiUsageOverview,
  getPaginatedAiUsageLogs,
  useQuery,
} from "wasp/client/operations";
import { formatMicroUsd } from "../../../ai-usage/pricing";
import { Button } from "../../../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../../client/components/ui/card";
import { cn } from "../../../client/utils";
import { DefaultLayout } from "../../layout/DefaultLayout";

type LogStatusFilter = "succeeded" | "failed" | "rejected" | "pending";

const statusFilters: (LogStatusFilter | "all")[] = [
  "all",
  "succeeded",
  "rejected",
  "failed",
  "pending",
];

export function AiUsagePage({ user }: { user: AuthUser }) {
  return (
    <DefaultLayout user={user}>
      <div className="space-y-6">
        <UsageOverview />
        <CallLog />
      </div>
    </DefaultLayout>
  );
}

function UsageOverview() {
  const { data: overview, isLoading, error } = useQuery(getAiUsageOverview);

  if (error) {
    return (
      <Card>
        <CardContent className="p-6">
          <p className="text-destructive font-medium">
            Could not load AI usage: {error.message}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6 xl:grid-cols-4">
        <StatCard
          icon={<Coins className="size-6" />}
          label="Spent today"
          value={
            isLoading
              ? "…"
              : formatMicroUsd(overview?.totalSpendInMicroUsd ?? 0)
          }
          detail={`${(overview?.totalTokens ?? 0).toLocaleString()} tokens`}
        />
        <StatCard
          icon={<Zap className="size-6" />}
          label="Calls today"
          value={isLoading ? "…" : String(overview?.totalCalls ?? 0)}
          detail={`${overview?.succeededCalls ?? 0} succeeded, ${
            overview?.failedCalls ?? 0
          } failed`}
        />
        <StatCard
          icon={<Ban className="size-6" />}
          label="Refused"
          value={isLoading ? "…" : String(overview?.rejectedCalls ?? 0)}
          detail="Blocked before reaching the provider"
          isAlerting={(overview?.rejectedCalls ?? 0) > 0}
        />
        <StatCard
          icon={<Copy className="size-6" />}
          label="Duplicates caught"
          value={isLoading ? "…" : String(overview?.replayedCalls ?? 0)}
          detail="Served from cache, cost nothing"
        />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Why requests were refused
            </CardTitle>
          </CardHeader>
          <CardContent>
            {overview?.rejectionsByReason.length ? (
              <ul className="space-y-2">
                {overview.rejectionsByReason.map((rejection) => (
                  <li
                    key={rejection.reason}
                    className="flex items-center justify-between text-sm"
                  >
                    <span className="text-muted-foreground font-mono text-xs">
                      {rejection.reason}
                    </span>
                    <span className="text-foreground font-medium">
                      {rejection.count}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">
                Nothing refused today.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Top spenders today</CardTitle>
          </CardHeader>
          <CardContent>
            {overview?.topSpenders.length ? (
              <ul className="space-y-2">
                {overview.topSpenders.map((spender) => (
                  <li
                    key={spender.userId}
                    className="flex items-center justify-between gap-4 text-sm"
                  >
                    <span className="text-muted-foreground truncate">
                      {spender.email ?? spender.userId}
                    </span>
                    <span className="text-foreground whitespace-nowrap font-medium">
                      {formatMicroUsd(spender.spendInMicroUsd)}{" "}
                      <span className="text-muted-foreground font-normal">
                        / {spender.calls} calls
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">
                No AI calls today.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  detail,
  isAlerting = false,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail: string;
  isAlerting?: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <div className="bg-muted flex size-11 items-center justify-center rounded-full">
          {icon}
        </div>
      </CardHeader>
      <CardContent>
        <h4
          className={cn("text-foreground text-2xl font-bold", {
            "text-destructive": isAlerting,
          })}
        >
          {value}
        </h4>
        <span className="text-muted-foreground text-sm font-medium">
          {label}
        </span>
        <p className="text-muted-foreground mt-1 text-xs">{detail}</p>
      </CardContent>
    </Card>
  );
}

function CallLog() {
  const [skipPages, setSkipPages] = useState(0);
  const [status, setStatus] = useState<LogStatusFilter | "all">("all");

  const { data, isLoading } = useQuery(getPaginatedAiUsageLogs, {
    skipPages,
    filter: status === "all" ? {} : { status },
  });

  const changeStatus = (nextStatus: LogStatusFilter | "all") => {
    setStatus(nextStatus);
    // A filter change makes the current page number meaningless.
    setSkipPages(0);
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-4">
        <CardTitle className="text-base">Call log</CardTitle>
        <div className="flex flex-wrap gap-1">
          {statusFilters.map((filter) => (
            <Button
              key={filter}
              variant={status === filter ? "default" : "ghost"}
              size="sm"
              onClick={() => changeStatus(filter)}
            >
              {filter}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-muted-foreground border-b text-xs uppercase">
              <tr>
                <th className="py-2 pr-4 font-medium">When</th>
                <th className="py-2 pr-4 font-medium">User</th>
                <th className="py-2 pr-4 font-medium">Operation</th>
                <th className="py-2 pr-4 font-medium">Status</th>
                <th className="py-2 pr-4 font-medium">Model</th>
                <th className="py-2 pr-4 text-right font-medium">Tokens</th>
                <th className="py-2 pr-4 text-right font-medium">Cost</th>
                <th className="py-2 pr-4 text-right font-medium">Latency</th>
              </tr>
            </thead>
            <tbody>
              {data?.logs.map((log) => (
                <tr key={log.id} className="border-b last:border-0">
                  <td className="text-muted-foreground whitespace-nowrap py-2 pr-4">
                    {new Date(log.createdAt).toLocaleTimeString()}
                  </td>
                  <td className="max-w-[14rem] truncate py-2 pr-4">
                    {log.userEmail ?? log.userId}
                  </td>
                  <td className="py-2 pr-4">{log.operation}</td>
                  <td className="py-2 pr-4">
                    <StatusBadge log={log} />
                  </td>
                  <td className="text-muted-foreground py-2 pr-4">
                    {log.model ?? "—"}
                  </td>
                  <td className="py-2 pr-4 text-right">
                    {log.promptTokens !== null || log.completionTokens !== null
                      ? (log.promptTokens ?? 0) + (log.completionTokens ?? 0)
                      : "—"}
                  </td>
                  <td className="py-2 pr-4 text-right">
                    {log.costInMicroUsd !== null
                      ? formatMicroUsd(log.costInMicroUsd)
                      : "—"}
                  </td>
                  <td className="text-muted-foreground py-2 pr-4 text-right">
                    {log.latencyInMs !== null ? `${log.latencyInMs}ms` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {!isLoading && !data?.logs.length && (
            <p className="text-muted-foreground py-6 text-center text-sm">
              No calls match this filter.
            </p>
          )}
        </div>

        <div className="mt-4 flex items-center justify-between">
          <Button
            variant="outline"
            size="sm"
            disabled={skipPages === 0}
            onClick={() => setSkipPages((page) => Math.max(0, page - 1))}
          >
            Previous
          </Button>
          <span className="text-muted-foreground text-xs">
            Page {skipPages + 1} of {Math.max(1, data?.totalPages ?? 1)}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={skipPages + 1 >= (data?.totalPages ?? 1)}
            onClick={() => setSkipPages((page) => page + 1)}
          >
            Next
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function StatusBadge({
  log,
}: {
  log: {
    status: string;
    rejectionReason: string | null;
    errorCode: string | null;
  };
}) {
  // The reason is the useful part: "rejected" alone does not tell an operator
  // whether they are looking at abuse or at a limit set too tight.
  const detail = log.rejectionReason ?? log.errorCode;

  return (
    <span className="flex flex-col">
      <span
        className={cn("font-medium", {
          "text-success": log.status === "succeeded",
          "text-destructive": log.status === "failed",
          "text-warning": log.status === "rejected",
          "text-muted-foreground": log.status === "pending",
        })}
      >
        {log.status}
      </span>
      {detail && (
        <span className="text-muted-foreground font-mono text-[10px]">
          {detail}
        </span>
      )}
    </span>
  );
}
