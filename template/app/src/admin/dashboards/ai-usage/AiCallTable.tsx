import { ChevronLeft, ChevronRight, Eye, SearchX } from "lucide-react";
import { Button } from "../../../client/components/ui/button";
import type {
  AdminAiCallRow,
  AdminAiUsageOutput,
} from "../../../demo-ai-app/ai-usage/adminTypes";
import { LoadingSpinner } from "../../layout/LoadingSpinner";
import { StatusBadge } from "./AiCallDetailSheet";
import {
  formatDateTime,
  formatDuration,
  formatNumber,
  formatUsdMicros,
  shortId,
} from "./formatters";

type Props = {
  calls: AdminAiCallRow[];
  pagination: AdminAiUsageOutput["pagination"] | undefined;
  isLoading: boolean;
  onSelect: (call: AdminAiCallRow) => void;
  onPageChange: (page: number) => void;
};

export function AiCallTable({
  calls,
  pagination,
  isLoading,
  onSelect,
  onPageChange,
}: Props) {
  return (
    <div className="border-border bg-card overflow-hidden rounded-md border shadow-sm">
      <div className="min-h-[480px] overflow-x-auto">
        <table className="w-full min-w-[1080px] table-fixed text-left text-sm">
          <thead className="bg-muted/60 text-muted-foreground border-border border-b text-xs uppercase">
            <tr>
              <th className="w-36 px-4 py-3 font-medium">Started</th>
              <th className="w-44 px-4 py-3 font-medium">User</th>
              <th className="w-40 px-4 py-3 font-medium">Status</th>
              <th className="w-48 px-4 py-3 font-medium">Operation</th>
              <th className="w-32 px-4 py-3 text-right font-medium">Cost</th>
              <th className="w-28 px-4 py-3 text-right font-medium">Tokens</th>
              <th className="w-24 px-4 py-3 text-right font-medium">Latency</th>
              <th className="w-16 px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {!isLoading &&
              calls.map((call) => {
                const userLabel =
                  call.user.username ??
                  call.user.email ??
                  shortId(call.user.id);
                const displayedCost =
                  call.actualCostMicros ?? call.reservedCostMicros;
                return (
                  <tr
                    key={call.id}
                    className="hover:bg-muted/35 transition-colors"
                  >
                    <td className="px-4 py-3">
                      <p className="font-mono text-xs">
                        {formatDateTime(call.createdAt)}
                      </p>
                      <p className="text-muted-foreground mt-1 font-mono text-xs">
                        {shortId(call.id)}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="truncate font-medium" title={userLabel}>
                        {userLabel}
                      </p>
                      <p
                        className="text-muted-foreground mt-1 truncate text-xs"
                        title={call.user.email ?? call.user.id}
                      >
                        {call.user.email ?? shortId(call.user.id)}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={call.status} />
                      {call.errorCode && (
                        <p
                          className="text-muted-foreground mt-1 truncate text-xs"
                          title={call.errorCode}
                        >
                          {call.errorCode}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <p className="truncate" title={call.operation}>
                        {call.operation}
                      </p>
                      <p className="text-muted-foreground mt-1 truncate text-xs">
                        {call.model ?? "Provider not started"}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs">
                      <p>{formatUsdMicros(displayedCost)}</p>
                      <p className="text-muted-foreground mt-1">
                        {call.actualCostMicros === null || call.costEstimated
                          ? "estimated"
                          : "actual"}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs">
                      {formatNumber(call.totalTokens)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs">
                      {formatDuration(call.latencyMs)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        title="View call details"
                        aria-label={`View call ${call.id}`}
                        onClick={() => onSelect(call)}
                      >
                        <Eye />
                      </Button>
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>

        {isLoading && <LoadingSpinner />}
        {!isLoading && calls.length === 0 && (
          <div className="flex min-h-80 flex-col items-center justify-center px-6 text-center">
            <SearchX className="text-muted-foreground size-8" />
            <p className="mt-3 text-sm font-medium">No calls found</p>
            <p className="text-muted-foreground mt-1 text-xs">
              The selected period and filters contain no admitted AI calls.
            </p>
          </div>
        )}
      </div>

      <div className="border-border flex min-h-14 items-center justify-between border-t px-4 py-2">
        <p className="text-muted-foreground text-xs">
          {pagination
            ? `${formatNumber(pagination.totalItems)} calls / page ${
                pagination.page
              } of ${pagination.totalPages}`
            : "Loading calls"}
        </p>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="size-8"
            title="Previous page"
            aria-label="Previous page"
            disabled={!pagination || pagination.page <= 1 || isLoading}
            onClick={() => pagination && onPageChange(pagination.page - 1)}
          >
            <ChevronLeft />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="size-8"
            title="Next page"
            aria-label="Next page"
            disabled={
              !pagination ||
              pagination.page >= pagination.totalPages ||
              isLoading
            }
            onClick={() => pagination && onPageChange(pagination.page + 1)}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
    </div>
  );
}
