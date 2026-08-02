import { Activity, RefreshCw, Search, WalletCards } from "lucide-react";
import { useEffect, useState } from "react";
import { type AuthUser } from "wasp/auth";
import { getAdminAiUsage, useQuery } from "wasp/client/operations";
import { Button } from "../../../client/components/ui/button";
import { Input } from "../../../client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../client/components/ui/select";
import { useDebounce } from "../../../client/hooks/useDebounce";
import {
  AI_CALL_STATUSES,
  type AdminAiCallRow,
  type AiCallStatus,
  type AiUsagePeriod,
} from "../../../demo-ai-app/ai-usage/adminTypes";
import { DefaultLayout } from "../../layout/DefaultLayout";
import { AiCallDetailSheet } from "./AiCallDetailSheet";
import { AiCallTable } from "./AiCallTable";
import { AiUsageSummary } from "./AiUsageSummary";
import {
  formatDateTime,
  formatDuration,
  formatUsdMicros,
  STATUS_LABELS,
} from "./formatters";

const PERIOD_OPTIONS: Array<{ value: AiUsagePeriod; label: string }> = [
  { value: "TODAY", label: "Today" },
  { value: "LAST_7_DAYS", label: "7 days" },
  { value: "LAST_30_DAYS", label: "30 days" },
];

export function AiUsageDashboardPage({ user }: { user: AuthUser }) {
  const [period, setPeriod] = useState<AiUsagePeriod>("TODAY");
  const [status, setStatus] = useState<AiCallStatus | undefined>();
  const [operation, setOperation] = useState<string | undefined>();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedCall, setSelectedCall] = useState<AdminAiCallRow | null>(null);
  const debouncedSearch = useDebounce(search.trim(), 300);

  const queryInput = {
    page,
    pageSize: 20,
    period,
    status,
    operation,
    search: debouncedSearch || undefined,
  };
  const { data, isLoading, error, refetch } = useQuery(
    getAdminAiUsage,
    queryInput,
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPage(1);
  }, [period, status, operation, debouncedSearch]);

  return (
    <DefaultLayout user={user}>
      <div className="space-y-5">
        <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Activity className="text-primary size-5" aria-hidden="true" />
              <h1 className="text-foreground text-xl font-semibold">
                AI Usage Control
              </h1>
            </div>
            <p className="text-muted-foreground mt-1 text-xs">
              Generated {formatDateTime(data?.generatedAt ?? null)} / UTC report
              periods
            </p>
          </div>

          <div
            className="border-border bg-muted/50 inline-flex h-9 w-fit items-center rounded-md border p-0.5"
            aria-label="Report period"
          >
            {PERIOD_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setPeriod(option.value)}
                className={`h-8 min-w-20 rounded-sm px-3 text-xs font-medium transition-colors ${
                  period === option.value
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </header>

        {error ? (
          <div className="border-destructive/40 bg-destructive/5 rounded-md border p-5">
            <p className="text-destructive text-sm font-semibold">
              Usage data could not be loaded
            </p>
            <p className="text-muted-foreground mt-1 text-xs">
              {error.message}
            </p>
          </div>
        ) : (
          <>
            <AiUsageSummary summary={data?.summary ?? EMPTY_SUMMARY} />

            <section className="border-border bg-card rounded-md border px-4 py-4 shadow-sm">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex items-center gap-3">
                  <div className="bg-muted flex size-9 items-center justify-center rounded-md">
                    <WalletCards className="text-muted-foreground size-4" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">Provider budget</p>
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      {formatUsdMicros(data?.summary.budgetSpentMicros ?? 0)}{" "}
                      spent /{" "}
                      {formatUsdMicros(data?.summary.budgetLimitMicros ?? 0)}{" "}
                      allocated
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-x-8 gap-y-2 text-right sm:grid-cols-3">
                  <CompactMetric
                    label="Reserved"
                    value={formatUsdMicros(
                      data?.summary.budgetReservedMicros ?? 0,
                    )}
                  />
                  <CompactMetric
                    label="Avg latency"
                    value={formatDuration(
                      data?.summary.averageLatencyMs ?? null,
                    )}
                  />
                  <CompactMetric
                    label="Available"
                    value={formatUsdMicros(
                      Math.max(
                        0,
                        (data?.summary.budgetLimitMicros ?? 0) -
                          (data?.summary.budgetSpentMicros ?? 0) -
                          (data?.summary.budgetReservedMicros ?? 0),
                      ),
                    )}
                  />
                </div>
              </div>
              <BudgetBar
                limit={data?.summary.budgetLimitMicros ?? 0}
                spent={data?.summary.budgetSpentMicros ?? 0}
                reserved={data?.summary.budgetReservedMicros ?? 0}
              />
            </section>

            <section aria-labelledby="calls-heading" className="space-y-3">
              <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                <h2 id="calls-heading" className="text-sm font-semibold">
                  Call ledger
                </h2>
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                  <div className="relative min-w-60 flex-1 sm:flex-none">
                    <Search className="text-muted-foreground pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2" />
                    <Input
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Call, request, provider or user"
                      aria-label="Search AI calls"
                      className="h-9 w-full pl-9 sm:w-72"
                    />
                  </div>
                  <Select
                    value={status ?? "ALL"}
                    onValueChange={(value) =>
                      setStatus(
                        value === "ALL" ? undefined : (value as AiCallStatus),
                      )
                    }
                  >
                    <SelectTrigger className="h-9 w-full sm:w-44">
                      <SelectValue placeholder="All statuses" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All statuses</SelectItem>
                      {AI_CALL_STATUSES.map((item) => (
                        <SelectItem key={item} value={item}>
                          {STATUS_LABELS[item]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={operation ?? "ALL"}
                    onValueChange={(value) =>
                      setOperation(value === "ALL" ? undefined : value)
                    }
                  >
                    <SelectTrigger className="h-9 w-full sm:w-48">
                      <SelectValue placeholder="All operations" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All operations</SelectItem>
                      {(data?.operations ?? []).map((item) => (
                        <SelectItem key={item} value={item}>
                          {item}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-9"
                    title="Refresh usage data"
                    aria-label="Refresh usage data"
                    disabled={isLoading}
                    onClick={() => void refetch()}
                  >
                    <RefreshCw className={isLoading ? "animate-spin" : ""} />
                  </Button>
                </div>
              </div>

              <AiCallTable
                calls={data?.calls ?? []}
                pagination={data?.pagination}
                isLoading={isLoading}
                onSelect={setSelectedCall}
                onPageChange={setPage}
              />
            </section>
          </>
        )}
      </div>

      <AiCallDetailSheet
        call={selectedCall}
        onOpenChange={(open) => !open && setSelectedCall(null)}
      />
    </DefaultLayout>
  );
}

const EMPTY_SUMMARY = {
  totalCalls: 0,
  succeededCalls: 0,
  failedCalls: 0,
  unknownCalls: 0,
  activeCalls: 0,
  successRate: 0,
  totalTokens: 0,
  averageLatencyMs: null,
  budgetLimitMicros: 0,
  budgetReservedMicros: 0,
  budgetSpentMicros: 0,
  budgetUserDays: 0,
};

function CompactMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-24">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="mt-0.5 font-mono text-xs font-semibold">{value}</p>
    </div>
  );
}

function BudgetBar({
  limit,
  spent,
  reserved,
}: {
  limit: number;
  spent: number;
  reserved: number;
}) {
  const denominator = Math.max(1, limit);
  const spentPercent = Math.min(100, (spent / denominator) * 100);
  const reservedPercent = Math.min(
    100 - spentPercent,
    (reserved / denominator) * 100,
  );

  return (
    <div
      className="bg-muted mt-4 flex h-2 w-full overflow-hidden rounded-full"
      title={`${spentPercent.toFixed(1)}% spent, ${reservedPercent.toFixed(
        1,
      )}% reserved`}
    >
      <span
        className="h-full bg-violet-500"
        style={{ width: `${spentPercent}%` }}
      />
      <span
        className="h-full bg-cyan-500"
        style={{ width: `${reservedPercent}%` }}
      />
    </div>
  );
}
