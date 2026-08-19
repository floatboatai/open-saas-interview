import { useEffect, useState } from "react";
import { getPaginatedAiUsageLogs, useQuery } from "wasp/client/operations";
import { Input } from "../../client/components/ui/input";
import { Label } from "../../client/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../client/components/ui/select";
import { useDebounce } from "../../client/hooks/useDebounce";
import { LoadingSpinner } from "../../admin/layout/LoadingSpinner";
import { AI_USAGE_STATUS } from "../constants";

export function AiUsageTable() {
  const [currentPage, setCurrentPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string | undefined>(
    undefined,
  );
  const [emailFilter, setEmailFilter] = useState<string | undefined>(undefined);

  const debouncedEmailFilter = useDebounce(emailFilter, 300);

  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedEmailFilter, statusFilter]);

  const { data, isLoading } = useQuery(getPaginatedAiUsageLogs, {
    skipPages: currentPage - 1,
    filter: {
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(debouncedEmailFilter
        ? { userEmailContains: debouncedEmailFilter }
        : {}),
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="border-border bg-card rounded-sm border shadow-sm">
        <div className="bg-muted/40 flex w-full flex-col gap-3 p-6">
          <span className="text-sm font-medium">Filters</span>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <Label htmlFor="email-filter" className="text-muted-foreground">
                email
              </Label>
              <Input
                id="email-filter"
                placeholder="user@example.com"
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setEmailFilter(value === "" ? undefined : value);
                }}
              />
            </div>
            <div className="flex items-center gap-2">
              <Label className="text-muted-foreground">status</Label>
              <Select
                onValueChange={(value) => {
                  setStatusFilter(value === "all" ? undefined : value);
                }}
              >
                <SelectTrigger className="w-[180px]">
                  <SelectValue placeholder="all" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">all</SelectItem>
                  {Object.values(AI_USAGE_STATUS).map((status) => (
                    <SelectItem key={status} value={status}>
                      {status}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {data?.totalPages ? (
              <div className="ml-auto flex items-center gap-2">
                <span className="text-sm">page</span>
                <Input
                  type="number"
                  min={1}
                  max={data.totalPages}
                  value={currentPage}
                  onChange={(e) => {
                    const value = parseInt(e.currentTarget.value, 10);
                    if (value >= 1 && value <= data.totalPages) {
                      setCurrentPage(value);
                    }
                  }}
                  className="w-20"
                />
                <span className="text-sm">/ {data.totalPages}</span>
              </div>
            ) : null}
          </div>
        </div>

        <div className="border-border grid grid-cols-12 border-t-4 px-4 py-4 md:px-6">
          <div className="col-span-3 font-medium">Time / User</div>
          <div className="col-span-2 font-medium">Action</div>
          <div className="col-span-2 font-medium">Status</div>
          <div className="col-span-1 font-medium">Credits</div>
          <div className="col-span-1 font-medium">Tokens</div>
          <div className="col-span-1 font-medium">Latency</div>
          <div className="col-span-2 font-medium">Error</div>
        </div>

        {isLoading && <LoadingSpinner />}

        {data?.logs.map((log) => (
          <div
            key={log.id}
            className="grid grid-cols-12 gap-2 border-t px-4 py-4 text-sm md:px-6"
          >
            <div className="col-span-3">
              <p>{new Date(log.createdAt).toLocaleString()}</p>
              <p className="text-muted-foreground">{log.userEmail ?? log.userId}</p>
            </div>
            <div className="col-span-2">{log.action}</div>
            <div className="col-span-2">{log.status}</div>
            <div className="col-span-1">{log.creditsCost}</div>
            <div className="col-span-1">{log.tokensUsed ?? "-"}</div>
            <div className="col-span-1">
              {log.latencyMs ? `${log.latencyMs}ms` : "-"}
            </div>
            <div className="text-muted-foreground col-span-2 truncate">
              {log.errorMessage ?? "-"}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
