import {
  Activity,
  AlertCircle,
  CheckCircle,
  Clock,
  DollarSign,
  Users,
  XCircle,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { type AuthUser } from "wasp/auth";
import {
  getAIUsageLogs,
  getAIUsageStats,
  getUserAIUsage,
  useQuery,
} from "wasp/client/operations";
import { Button } from "../../../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../../client/components/ui/card";
import { Input } from "../../../client/components/ui/input";
import { cn } from "../../../client/utils";
import { DefaultLayout } from "../../layout/DefaultLayout";

export function AIUsagePage({ user }: { user: AuthUser }) {
  const [activeTab, setActiveTab] = useState<"overview" | "users" | "logs">(
    "overview",
  );
  const [currentPage, setCurrentPage] = useState(1);
  const [filter, setFilter] = useState({
    operation: "",
    status: "",
  });

  const { data: stats, isLoading: statsLoading } = useQuery(getAIUsageStats, {
    days: 30,
  });
  const { data: userUsage, isLoading: userUsageLoading } = useQuery(
    getUserAIUsage,
    { days: 30, limit: 50 },
  );
  const { data: logs, isLoading: logsLoading } = useQuery(getAIUsageLogs, {
    page: currentPage,
    pageSize: 20,
    ...(filter.operation && { operation: filter.operation }),
    ...(filter.status && { status: filter.status }),
  });

  return (
    <DefaultLayout user={user}>
      <div className="space-y-6">
        <div>
          <h1 className="text-foreground text-3xl font-bold">
            AI Usage Analytics
          </h1>
          <p className="text-muted-foreground mt-2">
            Track and manage AI usage across your application
          </p>
        </div>

        <div className="flex gap-2">
          <Button
            variant={activeTab === "overview" ? "default" : "outline"}
            onClick={() => setActiveTab("overview")}
          >
            <Activity className="mr-2 h-4 w-4" />
            Overview
          </Button>
          <Button
            variant={activeTab === "users" ? "default" : "outline"}
            onClick={() => setActiveTab("users")}
          >
            <Users className="mr-2 h-4 w-4" />
            User Usage
          </Button>
          <Button
            variant={activeTab === "logs" ? "default" : "outline"}
            onClick={() => setActiveTab("logs")}
          >
            <Clock className="mr-2 h-4 w-4" />
            Usage Logs
          </Button>
        </div>

        {activeTab === "overview" && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <StatCard
                icon={<Activity className="h-5 w-5" />}
                label="Total Calls"
                value={stats?.totalCalls?.toLocaleString() || "0"}
                loading={statsLoading}
              />
              <StatCard
                icon={<CheckCircle className="h-5 w-5 text-green-500" />}
                label="Successful"
                value={stats?.successfulCalls?.toLocaleString() || "0"}
                loading={statsLoading}
              />
              <StatCard
                icon={<XCircle className="h-5 w-5 text-red-500" />}
                label="Failed"
                value={stats?.failedCalls?.toLocaleString() || "0"}
                loading={statsLoading}
              />
              <StatCard
                icon={<AlertCircle className="h-5 w-5 text-yellow-500" />}
                label="Throttled"
                value={stats?.throttledCalls?.toLocaleString() || "0"}
                loading={statsLoading}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <DollarSign className="h-5 w-5 text-green-500" />
                    Estimated Cost (Last 30 days)
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-4xl font-bold">
                    ${(stats?.totalCost || 0).toFixed(2)}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Zap className="h-5 w-5 text-blue-500" />
                    Average Duration
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-4xl font-bold">
                    {(stats?.averageDuration || 0).toFixed(0)}ms
                  </div>
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader>
                <CardTitle>Top Operations</CardTitle>
              </CardHeader>
              <CardContent>
                {statsLoading ? (
                  <div className="flex items-center justify-center py-8">
                    <div className="border-primary/30 border-t-primary h-8 w-8 animate-spin rounded-full border-4" />
                  </div>
                ) : (
                  <div className="space-y-3">
                    {stats?.topOperations?.map((op, index) => (
                      <div
                        key={op.operation}
                        className="flex items-center justify-between"
                      >
                        <div className="flex items-center gap-3">
                          <span className="text-muted-foreground text-sm font-medium">
                            #{index + 1}
                          </span>
                          <span className="font-medium">{op.operation}</span>
                        </div>
                        <span className="text-muted-foreground">
                          {op.count.toLocaleString()} calls
                        </span>
                      </div>
                    ))}
                    {(!stats?.topOperations ||
                      stats.topOperations.length === 0) && (
                      <div className="text-muted-foreground py-8 text-center">
                        No operation data available
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {activeTab === "users" && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5" />
                User AI Usage (Last 30 days)
              </CardTitle>
            </CardHeader>
            <CardContent>
              {userUsageLoading ? (
                <div className="flex items-center justify-center py-8">
                  <div className="border-primary/30 border-t-primary h-8 w-8 animate-spin rounded-full border-4" />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b">
                        <th className="px-4 py-3 text-left font-medium">
                          User
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          Total Calls
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          Total Cost
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          Avg Duration
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {userUsage?.map((user) => (
                        <tr
                          key={user.userId}
                          className="border-b last:border-b-0"
                        >
                          <td className="px-4 py-3">
                            <div>
                              <div className="font-medium">{user.email}</div>
                              <div className="text-muted-foreground text-sm">
                                {user.username}
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            {user.totalCalls.toLocaleString()}
                          </td>
                          <td className="px-4 py-3 text-right">
                            ${user.totalCost.toFixed(2)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {user.averageDuration.toFixed(0)}ms
                          </td>
                        </tr>
                      ))}
                      {(!userUsage || userUsage.length === 0) && (
                        <tr>
                          <td
                            colSpan={4}
                            className="text-muted-foreground py-8 text-center"
                          >
                            No user usage data available
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {activeTab === "logs" && (
          <div className="space-y-4">
            <div className="flex gap-4">
              <div className="flex-1">
                <Input
                  placeholder="Filter by operation..."
                  value={filter.operation}
                  onChange={(e) =>
                    setFilter({ ...filter, operation: e.target.value })
                  }
                />
              </div>
              <div className="flex-1">
                <Input
                  placeholder="Filter by status (success/failed/throttled)..."
                  value={filter.status}
                  onChange={(e) =>
                    setFilter({ ...filter, status: e.target.value })
                  }
                />
              </div>
            </div>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Clock className="h-5 w-5" />
                  AI Usage Logs
                </CardTitle>
              </CardHeader>
              <CardContent>
                {logsLoading ? (
                  <div className="flex items-center justify-center py-8">
                    <div className="border-primary/30 border-t-primary h-8 w-8 animate-spin rounded-full border-4" />
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="overflow-x-auto">
                      <table className="w-full">
                        <thead>
                          <tr className="border-b">
                            <th className="px-4 py-3 text-left font-medium">
                              Time
                            </th>
                            <th className="px-4 py-3 text-left font-medium">
                              User
                            </th>
                            <th className="px-4 py-3 text-left font-medium">
                              Operation
                            </th>
                            <th className="px-4 py-3 text-left font-medium">
                              Status
                            </th>
                            <th className="px-4 py-3 text-right font-medium">
                              Cost
                            </th>
                            <th className="px-4 py-3 text-right font-medium">
                              Duration
                            </th>
                            <th className="px-4 py-3 text-left font-medium">
                              Tokens
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {logs?.logs?.map((log) => (
                            <tr
                              key={log.id}
                              className="border-b last:border-b-0"
                            >
                              <td className="px-4 py-3">
                                {new Date(log.createdAt).toLocaleString()}
                              </td>
                              <td className="px-4 py-3">{log.userEmail}</td>
                              <td className="px-4 py-3">{log.operation}</td>
                              <td className="px-4 py-3">
                                <span
                                  className={cn(
                                    "rounded-full px-2 py-1 text-xs font-medium",
                                    log.status === "success" &&
                                      "bg-green-100 text-green-700",
                                    log.status === "failed" &&
                                      "bg-red-100 text-red-700",
                                    log.status === "throttled" &&
                                      "bg-yellow-100 text-yellow-700",
                                  )}
                                >
                                  {log.status}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-right">
                                {log.cost !== null
                                  ? `$${log.cost.toFixed(4)}`
                                  : "-"}
                              </td>
                              <td className="px-4 py-3 text-right">
                                {log.duration !== null
                                  ? `${log.duration}ms`
                                  : "-"}
                              </td>
                              <td className="px-4 py-3">
                                {log.inputTokens !== null ||
                                log.outputTokens !== null
                                  ? `${log.inputTokens || 0} / ${log.outputTokens || 0}`
                                  : "-"}
                              </td>
                            </tr>
                          ))}
                          {(!logs?.logs || logs.logs.length === 0) && (
                            <tr>
                              <td
                                colSpan={7}
                                className="text-muted-foreground py-8 text-center"
                              >
                                No logs available
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    {logs?.totalPages && logs.totalPages > 1 && (
                      <div className="flex items-center justify-center gap-2">
                        <Button
                          variant="outline"
                          disabled={currentPage === 1}
                          onClick={() =>
                            setCurrentPage((p) => Math.max(1, p - 1))
                          }
                        >
                          Previous
                        </Button>
                        <span className="text-muted-foreground">
                          Page {currentPage} of {logs.totalPages}
                        </span>
                        <Button
                          variant="outline"
                          disabled={currentPage >= logs.totalPages}
                          onClick={() =>
                            setCurrentPage((p) =>
                              Math.min(logs.totalPages, p + 1),
                            )
                          }
                        >
                          Next
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </DefaultLayout>
  );
}

function StatCard({
  icon,
  label,
  value,
  loading,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  loading: boolean;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-muted-foreground text-sm">{label}</p>
            <p className="mt-1 text-2xl font-bold">{loading ? "..." : value}</p>
          </div>
          <div className="bg-muted rounded-full p-2">{icon}</div>
        </div>
      </CardContent>
    </Card>
  );
}
