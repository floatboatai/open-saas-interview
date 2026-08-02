import {
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Database,
  ExternalLink,
  ShieldAlert,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../../client/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../../client/components/ui/sheet";
import type { AdminAiCallRow } from "../../../demo-ai-app/ai-usage/adminTypes";
import {
  formatDateTime,
  formatDuration,
  formatNumber,
  formatUsdMicros,
  shortId,
  STATUS_LABELS,
} from "./formatters";

type Props = {
  call: AdminAiCallRow | null;
  onOpenChange: (open: boolean) => void;
};

export function AiCallDetailSheet({ call, onOpenChange }: Props) {
  return (
    <Sheet open={call !== null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl lg:max-w-2xl">
        {call && <AiCallDetails call={call} />}
      </SheetContent>
    </Sheet>
  );
}

function AiCallDetails({ call }: { call: AdminAiCallRow }) {
  const userLabel =
    call.user.username ?? call.user.email ?? shortId(call.user.id);
  const terminalLabel = STATUS_LABELS[call.status];
  const lifecycle = [
    {
      label: "Admission committed",
      detail: "Credit and provider budget reserved",
      timestamp: call.createdAt,
      complete: true,
      icon: Database,
    },
    {
      label: "Provider ownership claimed",
      detail: call.providerAttemptId
        ? `Attempt ${shortId(call.providerAttemptId)}`
        : "Provider execution did not start",
      timestamp: call.providerStartedAt,
      complete: call.providerStartedAt !== null,
      icon: ExternalLink,
    },
    {
      label: terminalLabel,
      detail:
        call.errorCode ??
        (call.status === "SUCCEEDED"
          ? "Response and accounting committed"
          : "Waiting for a terminal settlement"),
      timestamp: call.completedAt,
      complete: call.completedAt !== null,
      icon: call.status === "SUCCEEDED" ? CheckCircle2 : ShieldAlert,
    },
  ];

  return (
    <div className="space-y-6 pb-6">
      <SheetHeader className="border-border border-b pb-5 pr-8">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={call.status} />
          {call.costEstimated && (
            <span className="border-border bg-muted text-muted-foreground rounded-full border px-2 py-0.5 text-xs">
              Estimated cost
            </span>
          )}
        </div>
        <SheetTitle>Call {shortId(call.id)}</SheetTitle>
        <SheetDescription>
          {userLabel} / {call.operation} / {formatDateTime(call.createdAt)}
        </SheetDescription>
      </SheetHeader>

      <section aria-labelledby="lifecycle-heading">
        <h3 id="lifecycle-heading" className="text-sm font-semibold">
          Lifecycle
        </h3>
        <ol className="mt-4 space-y-0">
          {lifecycle.map((step, index) => (
            <li key={step.label} className="relative flex gap-3 pb-5 last:pb-0">
              {index < lifecycle.length - 1 && (
                <span className="bg-border absolute left-[15px] top-8 h-[calc(100%-1.25rem)] w-px" />
              )}
              <span
                className={`relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full border ${
                  step.complete
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : "border-border bg-background text-muted-foreground"
                }`}
              >
                {step.complete ? (
                  <step.icon className="size-4" />
                ) : (
                  <Circle className="size-3" />
                )}
              </span>
              <div className="min-w-0 pt-0.5">
                <p className="text-sm font-medium">{step.label}</p>
                <p className="text-muted-foreground mt-0.5 text-xs">
                  {step.detail}
                </p>
                <p className="text-muted-foreground mt-1 font-mono text-xs">
                  {formatDateTime(step.timestamp)}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <DetailSection title="Accounting">
        <DetailGrid
          entries={[
            ["Reserved cost", formatUsdMicros(call.reservedCostMicros)],
            ["Actual cost", formatUsdMicros(call.actualCostMicros)],
            ["Cost overrun", formatUsdMicros(call.costOverrunMicros)],
            ["Pricing", call.pricingVersion],
            ["Credit reserved", call.creditReserved ? "Yes" : "No"],
            ["Credit charged", call.creditCharged ? "Yes" : "No"],
          ]}
        />
      </DetailSection>

      <DetailSection title="Provider usage">
        <DetailGrid
          entries={[
            ["Model", call.model ?? "--"],
            ["Latency", formatDuration(call.latencyMs)],
            ["Prompt tokens", formatNumber(call.promptTokens)],
            ["Cached tokens", formatNumber(call.cachedPromptTokens)],
            ["Completion tokens", formatNumber(call.completionTokens)],
            ["Total tokens", formatNumber(call.totalTokens)],
          ]}
        />
      </DetailSection>

      <DetailSection title="Correlation">
        <div className="space-y-3">
          <CopyValue label="Call ID" value={call.id} />
          <CopyValue label="Request ID" value={call.requestId} />
          <CopyValue label="Attempt ID" value={call.providerAttemptId} />
          <CopyValue label="Provider request" value={call.providerRequestId} />
          <CopyValue
            label="Provider response"
            value={call.providerResponseId}
          />
        </div>
      </DetailSection>
    </div>
  );
}

function DetailSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-border border-t pt-5">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function DetailGrid({ entries }: { entries: Array<[string, string]> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
      {entries.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-muted-foreground text-xs">{label}</dt>
          <dd className="mt-1 truncate text-sm font-medium" title={value}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function CopyValue({ label, value }: { label: string; value: string | null }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 1_500);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground text-xs">{label}</p>
        <p className="mt-1 truncate font-mono text-xs" title={value ?? "--"}>
          {value ?? "--"}
        </p>
      </div>
      {value && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8 shrink-0"
          title={`Copy ${label}`}
          aria-label={`Copy ${label}`}
          onClick={() => {
            void navigator.clipboard
              .writeText(value)
              .then(() => setCopied(true));
          }}
        >
          {copied ? <Check /> : <Copy />}
        </Button>
      )}
    </div>
  );
}

export function StatusBadge({ status }: { status: AdminAiCallRow["status"] }) {
  const styles = {
    RESERVED:
      "border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300",
    PROVIDER_STARTED:
      "border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300",
    SUCCEEDED:
      "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
    FAILED:
      "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300",
    OUTCOME_UNKNOWN:
      "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
  } satisfies Record<AdminAiCallRow["status"], string>;

  return (
    <span
      className={`inline-flex h-6 items-center rounded-full border px-2 text-xs font-medium ${styles[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
