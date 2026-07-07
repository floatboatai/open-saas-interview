import { useEffect, useState } from "react";
import { getAiUsageLogs, useQuery } from "wasp/client/operations";
import { Button } from "../../../client/components/ui/button";
import { Input } from "../../../client/components/ui/input";
import { Label } from "../../../client/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../client/components/ui/select";
import { useDebounce } from "../../../client/hooks/useDebounce";
import { LoadingSpinner } from "../../layout/LoadingSpinner";

const OPERATION_OPTIONS = [
  { value: "all", label: "All operations" },
  { value: "generateGptResponse", label: "Day Scheduler" },
  { value: "optimizePrompt", label: "Prompt Optimizer" },
  { value: "generateHtmlAnimation", label: "HTML Animation" },
];

const STATUS_OPTIONS = [
  { value: "all", label: "All statuses" },
  { value: "pending", label: "Pending" },
  { value: "succeeded", label: "Succeeded" },
  { value: "failed", label: "Failed" },
  { value: "rate_limited", label: "Rate limited" },
  { value: "insufficient_credits", label: "Insufficient credits" },
];

function formatCost(cents: number | null) {
  if (cents === null) {
    return "-";
  }

  return `$${(cents / 100).toFixed(4)}`;
}

export function AiUsageTable() {
  const [currentPage, setCurrentPage] = useState(1);
  const [emailFilter, setEmailFilter] = useState<string | undefined>(undefined);
  const [operationFilter, setOperationFilter] = useState<string | undefined>(
    undefined,
  );
  const [statusFilter, setStatusFilter] = useState<string | undefined>(undefined);

  const debouncedEmailFilter = useDebounce(emailFilter, 300);

  const { data, isLoading } = useQuery(getAiUsageLogs, {
    skipPages: currentPage - 1,
    filter: {
      ...(debouncedEmailFilter && { emailContains: debouncedEmailFilter }),
      ...(operationFilter && { operation: operationFilter }),
      ...(statusFilter && { status: statusFilter }),
    },
  });

  useEffect(
    function backToPageOne() {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCurrentPage(1);
    },
    [debouncedEmailFilter, operationFilter, statusFilter],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="border-border bg-card rounded-sm border shadow-sm">
        <div className="bg-muted/40 flex w-full flex-col items-start justify-between gap-3 p-6">
          <span className="text-sm font-medium">Filters:</span>
          <div className="flex w-full flex-wrap items-center gap-3">
            <Label htmlFor="email-filter" className="text-muted-foreground text-sm">
              email:
            </Label>
            <Input
              id="email-filter"
              type="text"
              placeholder="user@example.com"
              className="max-w-xs"
              onChange={(event) => {
                const value = event.currentTarget.value;
                setEmailFilter(value === "" ? undefined : value);
              }}
            />

            <Select
              value={operationFilter ?? "all"}
              onValueChange={(value) =>
                setOperationFilter(value === "all" ? undefined : value)
              }
            >
              <SelectTrigger className="w-[220px]">
                <SelectValue placeholder="Operation" />
              </SelectTrigger>
              <SelectContent>
                {OPERATION_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={statusFilter ?? "all"}
              onValueChange={(value) =>
                setStatusFilter(value === "all" ? undefined : value)
              }
            >
              <SelectTrigger className="w-[220px]">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                {STATUS_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {isLoading ? (
          <div className="p-6">
            <LoadingSpinner />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full table-auto">
              <thead>
                <tr className="bg-muted/40 text-left">
                  <th className="px-4 py-4 font-medium">Time</th>
                  <th className="px-4 py-4 font-medium">User</th>
                  <th className="px-4 py-4 font-medium">Operation</th>
                  <th className="px-4 py-4 font-medium">Status</th>
                  <th className="px-4 py-4 font-medium">Model</th>
                  <th className="px-4 py-4 font-medium">Tokens</th>
                  <th className="px-4 py-4 font-medium">Cost</th>
                  <th className="px-4 py-4 font-medium">Error</th>
                </tr>
              </thead>
              <tbody>
                {data?.logs.map((log) => (
                  <tr key={log.id} className="border-border border-t">
                    <td className="px-4 py-4 text-sm">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-4 text-sm">
                      {log.user.email ?? log.user.username ?? log.user.id}
                    </td>
                    <td className="px-4 py-4 text-sm">{log.operation}</td>
                    <td className="px-4 py-4 text-sm">{log.status}</td>
                    <td className="px-4 py-4 text-sm">{log.model ?? "-"}</td>
                    <td className="px-4 py-4 text-sm">
                      {log.totalTokens ?? "-"}
                    </td>
                    <td className="px-4 py-4 text-sm">
                      {formatCost(log.estimatedCostCents)}
                    </td>
                    <td className="text-muted-foreground max-w-xs truncate px-4 py-4 text-sm">
                      {log.errorMessage ?? "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data && data.totalPages > 1 && (
          <div className="flex items-center justify-between px-6 py-4">
            <span className="text-muted-foreground text-sm">
              Page {currentPage} of {data.totalPages}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((page) => page - 1)}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                disabled={currentPage >= data.totalPages}
                onClick={() => setCurrentPage((page) => page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
