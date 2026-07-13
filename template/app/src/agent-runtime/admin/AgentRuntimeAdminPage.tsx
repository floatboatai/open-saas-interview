import {
  Activity,
  AlertTriangle,
  Check,
  Clock3,
  Coins,
  Eye,
  Film,
  RefreshCw,
  ShieldAlert,
  Square,
  WandSparkles,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { AuthUser } from "wasp/auth";
import {
  acknowledgeAgentAlert,
  cancelAgentRun,
  getAdminAgentRun,
  getAdminAgentRuns,
  getAdminAgentWorkloads,
  getAgentAlerts,
  getAgentMetrics,
  retryAgentRun,
  revealAgentRunSensitiveContent,
  revealPromptDraftSensitiveContent,
  useQuery,
} from "wasp/client/operations";
import { Breadcrumb } from "../../admin/layout/Breadcrumb";
import { DefaultLayout } from "../../admin/layout/DefaultLayout";
import { Button } from "../../client/components/ui/button";
import { Card, CardContent } from "../../client/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../client/components/ui/dialog";
import { Input } from "../../client/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../client/components/ui/select";
import { Textarea } from "../../client/components/ui/textarea";
import { toast } from "../../client/hooks/use-toast";
import { isActiveAgentRunStatus, useAgentPolling } from "../polling";
import { buildAgentRunThreadTree } from "../thread";

const EMPTY_RUN_ID = "00000000-0000-0000-0000-000000000000";
const RUN_STATUSES = [
  "QUEUED",
  "RUNNING",
  "VALIDATING",
  "REPAIRING",
  "SUCCEEDED",
  "FAILED",
  "CANCELLED",
] as const;

type RevealedContent = Awaited<
  ReturnType<typeof revealAgentRunSensitiveContent>
>;
type RevealedPromptDraft = Awaited<
  ReturnType<typeof revealPromptDraftSensitiveContent>
>;

/** Renders the administrator's Agent Runtime observability console. */
export function AgentRuntimeAdminPage({ user }: { user: AuthUser }) {
  const [status, setStatus] = useState<string>("ALL");
  const [mode, setMode] = useState<string>("ALL");
  const [threadId, setThreadId] = useState("");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [revealOpen, setRevealOpen] = useState(false);
  const [revealReason, setRevealReason] = useState("");
  const [revealedContent, setRevealedContent] =
    useState<RevealedContent | null>(null);
  const [revealedPromptDraft, setRevealedPromptDraft] =
    useState<RevealedPromptDraft | null>(null);
  const runsQuery = useQuery(
    getAdminAgentRuns,
    {
      take: 50,
      status:
        status === "ALL"
          ? undefined
          : (status as (typeof RUN_STATUSES)[number]),
      mode: mode === "ALL" ? undefined : (mode as "GENERATE" | "REVISE"),
      threadId: isUuid(threadId.trim()) ? threadId.trim() : undefined,
    },
    { refetchInterval: 2_500 },
  );
  const metricsQuery = useQuery(getAgentMetrics, undefined, {
    refetchInterval: 5_000,
  });
  const alertsQuery = useQuery(getAgentAlerts, undefined, {
    refetchInterval: 5_000,
  });
  const workloadsQuery = useQuery(getAdminAgentWorkloads, undefined, {
    refetchInterval: 5_000,
  });
  const activeRunId = selectedRunId ?? runsQuery.data?.[0]?.id ?? null;
  const detailQuery = useQuery(
    getAdminAgentRun,
    { runId: activeRunId ?? EMPTY_RUN_ID },
    {
      enabled: Boolean(activeRunId),
    },
  );
  const shouldPoll =
    runsQuery.data?.some((run) => isActiveAgentRunStatus(run.status)) ?? false;
  useAgentPolling(
    shouldPoll,
    async () => {
      await runsQuery.refetch();
      if (activeRunId) await detailQuery.refetch();
    },
    2_500,
  );

  /** Reveals encrypted content only after the required reason is supplied. */
  const handleReveal = async () => {
    if (!activeRunId || revealReason.trim().length < 10) return;
    const content = await revealAgentRunSensitiveContent({
      runId: activeRunId,
      reason: revealReason,
      requestId: crypto.randomUUID(),
    });
    setRevealedContent(content);
    toast({ title: "Sensitive content revealed and audited" });
  };

  /** Cancels the selected run and records the administrator's reason. */
  const handleCancel = async () => {
    if (!activeRunId) return;
    const reason = requestAdminReason("Reason for cancelling this run");
    if (!reason) return;
    await cancelAgentRun({ runId: activeRunId, reason });
    await Promise.all([runsQuery.refetch(), detailQuery.refetch()]);
  };

  /** Creates a child retry and records the administrator's reason. */
  const handleRetry = async () => {
    if (!activeRunId) return;
    const reason = requestAdminReason("Reason for retrying this run");
    if (!reason) return;
    const run = await retryAgentRun({
      runId: activeRunId,
      reason,
      idempotencyKey: crypto.randomUUID(),
    });
    setSelectedRunId(run.id);
    await runsQuery.refetch();
  };

  /** Reveals one Prompt Draft only after collecting an auditable reason. */
  const handleRevealPromptDraft = async (draftId: string) => {
    const reason = window
      .prompt("Reason for revealing this Prompt Draft")
      ?.trim();
    if (!reason || reason.length < 10) {
      toast({
        title: "A reason of at least 10 characters is required",
        variant: "destructive",
      });
      return;
    }
    const content = await revealPromptDraftSensitiveContent({
      draftId,
      reason,
      requestId: crypto.randomUUID(),
    });
    setRevealedPromptDraft(content);
    toast({ title: "Prompt Draft revealed and audited" });
  };

  const detail = detailQuery.data;

  return (
    <DefaultLayout user={user}>
      <Breadcrumb pageName="Agent Runtime" />
      <div className="space-y-6">
        <section className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          <MetricCard
            icon={Activity}
            label="Runs / 24h"
            value={metricsQuery.data?.totalRuns ?? 0}
          />
          <MetricCard
            icon={Check}
            label="Success"
            value={`${metricsQuery.data?.successRatePercent ?? 0}%`}
          />
          <MetricCard
            icon={Clock3}
            label="P95 model latency"
            value={`${metricsQuery.data?.p95DurationMs ?? 0} ms`}
          />
          <MetricCard
            icon={Coins}
            label="Cost"
            value={formatCost(metricsQuery.data?.totalCostMicros ?? 0)}
          />
          <MetricCard
            icon={RefreshCw}
            label="Retry rate"
            value={`${metricsQuery.data?.retryRatePercent ?? 0}%`}
          />
          <MetricCard
            icon={ShieldAlert}
            label="Open alerts"
            value={metricsQuery.data?.openAlerts ?? 0}
          />
        </section>

        <section className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          <MetricCard
            icon={WandSparkles}
            label="Prompt active / queued"
            value={`${workloadsQuery.data?.promptActive ?? 0} / ${
              workloadsQuery.data?.promptQueued ?? 0
            }`}
          />
          <MetricCard
            icon={Film}
            label="Video active / queued"
            value={`${workloadsQuery.data?.videoActive ?? 0} / ${
              workloadsQuery.data?.videoQueued ?? 0
            }`}
          />
          <MetricCard
            icon={Check}
            label="Video success"
            value={`${workloadsQuery.data?.videoSuccessRatePercent ?? 0}%`}
          />
          <MetricCard
            icon={Clock3}
            label="P95 video render"
            value={`${workloadsQuery.data?.videoP95DurationMs ?? 0} ms`}
          />
          <MetricCard
            icon={Coins}
            label="Video storage"
            value={formatBytes(workloadsQuery.data?.videoStorageBytes ?? 0)}
          />
          <MetricCard
            icon={Activity}
            label="Prompt jobs / 24h"
            value={workloadsQuery.data?.promptJobs.length ?? 0}
          />
        </section>

        <section className="grid gap-6 xl:grid-cols-2">
          <RuntimeTable title="Prompt optimization jobs">
            <thead className="bg-muted text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Mode</th>
                <th className="px-3 py-2 font-medium">Draft</th>
                <th className="px-3 py-2 text-right font-medium">Cost</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {workloadsQuery.data?.promptJobs.map((job) => (
                <tr key={job.id} className="border-t">
                  <td className="px-3 py-2">{job.status}</td>
                  <td className="px-3 py-2 text-xs">{job.mode}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {job.draftId.slice(0, 8)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {formatCost(job.actualCostMicros)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button
                      size="icon"
                      variant="ghost"
                      title="Reveal Prompt Draft"
                      onClick={() => handleRevealPromptDraft(job.draftId)}
                    >
                      <Eye />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </RuntimeTable>
          <RuntimeTable title="Video jobs">
            <thead className="bg-muted text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Progress</th>
                <th className="px-3 py-2 font-medium">Preset</th>
                <th className="px-3 py-2 text-right font-medium">Storage</th>
              </tr>
            </thead>
            <tbody>
              {workloadsQuery.data?.videoJobs.map((job) => (
                <tr key={job.id} className="border-t">
                  <td className="px-3 py-2">{job.status}</td>
                  <td className="px-3 py-2">{job.progress}%</td>
                  <td className="px-3 py-2 text-xs">
                    {job.durationSeconds}s ·{" "}
                    {job.resolution === "HD_720" ? "720p" : "1080p"}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {formatBytes(job.storageBytes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </RuntimeTable>
        </section>

        <section className="grid gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(380px,0.75fr)]">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-semibold">Runs</h2>
              <div className="flex flex-wrap gap-2">
                <Input
                  className="w-64 font-mono text-xs"
                  value={threadId}
                  placeholder="Filter by thread UUID"
                  onChange={(event) => setThreadId(event.currentTarget.value)}
                />
                <Select value={mode} onValueChange={setMode}>
                  <SelectTrigger className="w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All modes</SelectItem>
                    <SelectItem value="GENERATE">GENERATE</SelectItem>
                    <SelectItem value="REVISE">REVISE</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger className="w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All statuses</SelectItem>
                    {RUN_STATUSES.map((item) => (
                      <SelectItem key={item} value={item}>
                        {item}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="overflow-x-auto border">
              <table className="w-full text-left text-sm">
                <thead className="bg-muted text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Mode</th>
                    <th className="px-3 py-2 font-medium">Run</th>
                    <th className="px-3 py-2 font-medium">Created</th>
                    <th className="px-3 py-2 text-right font-medium">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {runsQuery.data?.map((run) => (
                    <tr
                      key={run.id}
                      className={
                        activeRunId === run.id
                          ? "bg-accent"
                          : "hover:bg-muted/50"
                      }
                    >
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          className="w-full text-left"
                          onClick={() => setSelectedRunId(run.id)}
                        >
                          {run.status}
                        </button>
                      </td>
                      <td className="px-3 py-2 text-xs">{run.mode}</td>
                      <td className="px-3 py-2 font-mono text-xs">
                        {run.id.slice(0, 8)}
                      </td>
                      <td className="text-muted-foreground px-3 py-2">
                        {run.createdAt.toLocaleString()}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {formatCost(run.actualCostMicros)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="min-w-0 border p-4">
            {!detail && (
              <p className="text-muted-foreground text-sm">Select a run.</p>
            )}
            {detail && (
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{detail.status}</p>
                    <p className="text-muted-foreground mt-1 break-all font-mono text-xs">
                      {detail.id}
                    </p>
                    <p className="text-muted-foreground mt-2 text-xs">
                      {detail.mode} · thread {detail.threadId}
                    </p>
                    {detail.parentRunId && (
                      <p className="text-muted-foreground mt-1 break-all font-mono text-xs">
                        parent {detail.parentRunId}
                      </p>
                    )}
                  </div>
                  <div className="flex gap-1">
                    {!isTerminalStatus(detail.status) && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleCancel}
                      >
                        <Square /> Cancel
                      </Button>
                    )}
                    {isTerminalStatus(detail.status) &&
                      detail.status !== "SUCCEEDED" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={handleRetry}
                        >
                          <RefreshCw /> Retry
                        </Button>
                      )}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setRevealOpen(true)}
                    >
                      <Eye /> Reveal
                    </Button>
                  </div>
                </div>
                <div className="space-y-2">
                  {detail.steps.map((step) => (
                    <div
                      key={step.id}
                      className="flex items-start justify-between gap-4 border-b py-2 text-sm"
                    >
                      <div>
                        <p className="font-medium">{step.kind}</p>
                        {step.errorMessage && (
                          <p className="text-destructive mt-1 text-xs">
                            {step.errorMessage}
                          </p>
                        )}
                      </div>
                      <span className="text-muted-foreground">
                        {step.status} · {step.attemptCount}
                      </span>
                    </div>
                  ))}
                </div>
                <div>
                  <h3 className="mb-2 text-sm font-semibold">
                    Version lineage
                  </h3>
                  <div className="border py-2">
                    {buildAgentRunThreadTree(detail.threadVersions).map(
                      ({ run, depth }) => (
                        <button
                          key={run.id}
                          type="button"
                          className="hover:bg-muted/50 flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs"
                          style={{ paddingLeft: `${12 + depth * 18}px` }}
                          onClick={() => setSelectedRunId(run.id)}
                        >
                          <span className="font-mono">
                            {run.mode} · {run.id.slice(0, 8)}
                          </span>
                          <span className="text-muted-foreground">
                            {run.status}
                          </span>
                        </button>
                      ),
                    )}
                  </div>
                </div>
                <div>
                  <h3 className="mb-2 text-sm font-semibold">
                    Model invocations
                  </h3>
                  <div className="space-y-2">
                    {detail.invocations.map((invocation) => (
                      <div
                        key={invocation.id}
                        className="bg-muted/50 grid grid-cols-2 gap-2 p-3 text-xs"
                      >
                        <span>
                          {invocation.model} · attempt {invocation.attempt}
                        </span>
                        <span className="text-right">
                          {invocation.durationMs ?? 0} ms
                        </span>
                        <span>
                          {(invocation.inputTokens ?? 0) +
                            (invocation.outputTokens ?? 0)}{" "}
                          tokens
                        </span>
                        <span className="text-right">
                          {formatCost(invocation.costMicros)}
                        </span>
                        {invocation.errorCategory && (
                          <span className="text-destructive col-span-2">
                            {invocation.errorCategory}
                            {invocation.errorCode
                              ? ` · ${invocation.errorCode}`
                              : ""}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        <section>
          <h2 className="mb-3 font-semibold">Alerts</h2>
          <div className="grid gap-3 lg:grid-cols-2">
            {alertsQuery.data?.map((alert) => (
              <div
                key={alert.id}
                className="flex items-start justify-between gap-4 border p-4"
              >
                <div className="flex gap-3">
                  <AlertTriangle className="mt-0.5 h-5 w-5" />
                  <div>
                    <p className="font-medium">{alert.title}</p>
                    <p className="text-muted-foreground mt-1 text-xs">
                      {alert.type} · {alert.severity} · {alert.occurrenceCount}{" "}
                      occurrences
                    </p>
                  </div>
                </div>
                {!alert.acknowledgedAt && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await acknowledgeAgentAlert({ alertId: alert.id });
                      await alertsQuery.refetch();
                    }}
                  >
                    <Check /> Acknowledge
                  </Button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      <Dialog open={revealOpen} onOpenChange={setRevealOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Reveal sensitive Agent content</DialogTitle>
            <DialogDescription>
              This action decrypts retained prompts and model responses and
              writes an immutable audit record.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={revealReason}
            minLength={10}
            placeholder="Investigation reason"
            onChange={(event) => setRevealReason(event.currentTarget.value)}
          />
          {revealedContent && (
            <div className="max-h-96 space-y-4 overflow-auto border p-3 text-xs">
              <SensitiveBlock
                title="Original prompt"
                value={revealedContent.originalPrompt}
              />
              <SensitiveBlock
                title="Optimized prompt"
                value={revealedContent.optimizedPrompt}
              />
              {revealedContent.responses.map((response) => (
                <SensitiveBlock
                  key={response.invocationId}
                  title={`Response ${response.invocationId}`}
                  value={response.response}
                />
              ))}
            </div>
          )}
          <DialogFooter>
            <Button
              disabled={revealReason.trim().length < 10}
              onClick={handleReveal}
            >
              <Eye /> Reveal and audit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(revealedPromptDraft)}
        onOpenChange={(open) => !open && setRevealedPromptDraft(null)}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Audited Prompt Draft versions</DialogTitle>
            <DialogDescription>
              Every immutable candidate is shown in sequence. This access has
              already been written to the administrator audit log.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-4 overflow-auto border p-3 text-xs">
            {revealedPromptDraft?.versions.map((version) => (
              <SensitiveBlock
                key={version.id}
                title={`${version.source} · ${version.id}`}
                value={version.content}
              />
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </DefaultLayout>
  );
}

/** Renders one stable metric tile without nesting dashboard cards. */
function MetricCard({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Activity;
  label: string;
  value: string | number;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-muted-foreground flex items-center gap-2 text-xs">
          <Icon className="h-4 w-4" />
          {label}
        </div>
        <p className="mt-2 text-xl font-semibold">{value}</p>
      </CardContent>
    </Card>
  );
}

/** Frames one compact operational table without nesting cards. */
function RuntimeTable({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-3">
      <h2 className="font-semibold">{title}</h2>
      <div className="max-h-80 overflow-auto border">
        <table className="w-full text-left text-sm">{children}</table>
      </div>
    </div>
  );
}

/** Renders decrypted content only inside the audited reveal dialog. */
function SensitiveBlock({
  title,
  value,
}: {
  title: string;
  value: string | null;
}) {
  return (
    <div>
      <p className="font-semibold">{title}</p>
      <pre className="mt-1 whitespace-pre-wrap break-words">
        {value ?? "Content removed by retention policy."}
      </pre>
    </div>
  );
}

/** Collects the administrator's reason before a privileged state change. */
function requestAdminReason(message: string): string | null {
  const reason = window.prompt(message)?.trim();
  return reason && reason.length >= 3 ? reason : null;
}

/** Identifies terminal states for operator actions. */
function isTerminalStatus(status: string): boolean {
  return (
    status === "SUCCEEDED" || status === "FAILED" || status === "CANCELLED"
  );
}

/** Formats integer micro-currency units for dashboard metrics. */
function formatCost(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(4)}`;
}

/** Formats stored video bytes for compact operator metrics. */
function formatBytes(bytes: number): string {
  if (bytes < 1_024) return `${bytes} B`;
  if (bytes < 1_024 * 1_024) return `${(bytes / 1_024).toFixed(1)} KB`;
  return `${(bytes / (1_024 * 1_024)).toFixed(1)} MB`;
}

/** Checks whether a filter can be sent to the UUID-validated admin query. */
function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}
