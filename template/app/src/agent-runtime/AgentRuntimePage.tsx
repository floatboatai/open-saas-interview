import {
  AlertTriangle,
  CheckCircle2,
  Clipboard,
  Clock3,
  Download,
  Film,
  GitBranch,
  Loader2,
  Play,
  RefreshCw,
  Square,
  Trash2,
  WandSparkles,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { config as waspClientConfig } from "wasp/client";
import {
  approveAnimationPromptDraft,
  cancelAgentRun,
  cancelAnimationVideo,
  cancelPromptOptimization,
  createAnimationPromptDraft,
  createAnimationVideo,
  createAnimationVideoDownloadUrl,
  deleteAnimationArtifact,
  deleteAnimationVideo,
  getAgentRun,
  getAgentRunThread,
  getAnimationPromptDraft,
  getAnimationVideoJobs,
  getMyAgentRuns,
  optimizeAnimationPromptDraft,
  retryAgentRun,
  retryAnimationVideo,
  useQuery,
} from "wasp/client/operations";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "../client/components/ui/accordion";
import { Button } from "../client/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../client/components/ui/dialog";
import { Label } from "../client/components/ui/label";
import { Textarea } from "../client/components/ui/textarea";
import { toast } from "../client/hooks/use-toast";
import { cn } from "../client/utils";
import type { AnimationVideoJobView, SerializableJson } from "./contracts";
import { isActiveAgentRunStatus, useAgentPolling } from "./polling";
import { buildAnimationSrcDoc } from "./preview";
import { buildAgentRunThreadTree } from "./thread";

const EMPTY_RUN_ID = "00000000-0000-0000-0000-000000000000";
const EMPTY_DRAFT_ID = EMPTY_RUN_ID;

/** Renders the user-facing animation Agent workspace. */
export function AgentRuntimePage() {
  const [prompt, setPrompt] = useState("");
  const [revisionInstruction, setRevisionInstruction] = useState("");
  const [revisionDraftId, setRevisionDraftId] = useState<string | null>(null);
  const [revisionSourceRunId, setRevisionSourceRunId] = useState<string | null>(
    null,
  );
  const [draftId, setDraftId] = useState<string | null>(null);
  const [candidatePrompt, setCandidatePrompt] = useState("");
  const [selectedPromptVersionId, setSelectedPromptVersionId] = useState<
    string | null
  >(null);
  const [isCreatingDraft, setIsCreatingDraft] = useState(false);
  const [isOptimizingDraft, setIsOptimizingDraft] = useState(false);
  const [pendingDraftOptimizationJobId, setPendingDraftOptimizationJobId] =
    useState<string | null>(null);
  const [isApprovingDraft, setIsApprovingDraft] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [isRevising, setIsRevising] = useState(false);
  const [isOptimizingRevision, setIsOptimizingRevision] = useState(false);
  const [
    pendingRevisionOptimizationJobId,
    setPendingRevisionOptimizationJobId,
  ] = useState<string | null>(null);
  const [videoPanelOpen, setVideoPanelOpen] = useState(false);
  const [revisionDialogOpen, setRevisionDialogOpen] = useState(false);
  const [videoDuration, setVideoDuration] = useState<3 | 5 | 10>(5);
  const [videoResolution, setVideoResolution] = useState<
    "HD_720" | "FULL_HD_1080"
  >("HD_720");
  const [isCreatingVideo, setIsCreatingVideo] = useState(false);
  const appliedDraftVersion = useRef<string | null>(null);
  const appliedRevisionDraftVersion = useRef<string | null>(null);
  const runsQuery = useQuery(getMyAgentRuns);
  const activeRunId = selectedRunId ?? runsQuery.data?.[0]?.id ?? null;
  const detailQuery = useQuery(
    getAgentRun,
    { runId: activeRunId ?? EMPTY_RUN_ID },
    {
      enabled: Boolean(activeRunId),
    },
  );
  const threadQuery = useQuery(
    getAgentRunThread,
    { runId: activeRunId ?? EMPTY_RUN_ID, take: 100 },
    { enabled: Boolean(activeRunId) },
  );
  const draftQuery = useQuery(
    getAnimationPromptDraft,
    { draftId: draftId ?? EMPTY_DRAFT_ID },
    { enabled: Boolean(draftId) },
  );
  const revisionDraftQuery = useQuery(
    getAnimationPromptDraft,
    { draftId: revisionDraftId ?? EMPTY_DRAFT_ID },
    { enabled: Boolean(revisionDraftId) },
  );
  const videoJobsQuery = useQuery(
    getAnimationVideoJobs,
    { runId: activeRunId ?? EMPTY_RUN_ID },
    { enabled: Boolean(activeRunId) },
  );
  const draftOptimizationActive =
    draftQuery.data?.optimizationJobs.some((job) =>
      ["QUEUED", "RUNNING"].includes(job.status),
    ) ?? false;
  const revisionOptimizationActive =
    revisionDraftQuery.data?.optimizationJobs.some((job) =>
      ["QUEUED", "RUNNING"].includes(job.status),
    ) ?? false;
  const videoJobActive =
    videoJobsQuery.data?.some((job) => !isTerminalVideoStatus(job.status)) ??
    false;
  const shouldPoll =
    (runsQuery.data?.some((run) => isActiveAgentRunStatus(run.status)) ??
      false) ||
    draftOptimizationActive ||
    Boolean(pendingDraftOptimizationJobId) ||
    revisionOptimizationActive ||
    Boolean(pendingRevisionOptimizationJobId) ||
    videoJobActive;
  useAgentPolling(
    shouldPoll,
    async () => {
      await runsQuery.refetch();
      if (activeRunId) await detailQuery.refetch();
      if (activeRunId) await threadQuery.refetch();
      if (draftId) await draftQuery.refetch();
      if (revisionDraftId) await revisionDraftQuery.refetch();
      if (activeRunId) await videoJobsQuery.refetch();
    },
    2_500,
  );

  useEffect(() => {
    const draft = draftQuery.data;
    if (
      !draft?.currentVersionId ||
      appliedDraftVersion.current === draft.currentVersionId
    ) {
      return;
    }
    const current = draft.versions.find(
      (version) => version.id === draft.currentVersionId,
    );
    if (!current?.content) return;
    appliedDraftVersion.current = current.id;
    setSelectedPromptVersionId(current.id);
    setCandidatePrompt(current.content);
  }, [draftQuery.data]);

  useEffect(() => {
    if (!pendingDraftOptimizationJobId) return;
    const job = draftQuery.data?.optimizationJobs.find(
      (candidate) => candidate.id === pendingDraftOptimizationJobId,
    );
    if (job && !["QUEUED", "RUNNING"].includes(job.status)) {
      setPendingDraftOptimizationJobId(null);
    }
  }, [draftQuery.data, pendingDraftOptimizationJobId]);

  useEffect(() => {
    const draft = revisionDraftQuery.data;
    if (
      !draft?.currentVersionId ||
      appliedRevisionDraftVersion.current === draft.currentVersionId
    ) {
      return;
    }
    const current = draft.versions.find(
      (version) => version.id === draft.currentVersionId,
    );
    if (!current?.content) return;
    appliedRevisionDraftVersion.current = current.id;
    setRevisionInstruction(current.content);
  }, [revisionDraftQuery.data]);

  useEffect(() => {
    if (!pendingRevisionOptimizationJobId) return;
    const job = revisionDraftQuery.data?.optimizationJobs.find(
      (candidate) => candidate.id === pendingRevisionOptimizationJobId,
    );
    if (job && !["QUEUED", "RUNNING"].includes(job.status)) {
      setPendingRevisionOptimizationJobId(null);
    }
  }, [pendingRevisionOptimizationJobId, revisionDraftQuery.data]);

  const srcDoc = useMemo(() => {
    const artifact = detailQuery.data?.artifact;
    return artifact ? buildAnimationSrcDoc(artifact) : null;
  }, [detailQuery.data?.artifact]);
  const threadNodes = useMemo(
    () => buildAgentRunThreadTree(threadQuery.data?.items ?? []),
    [threadQuery.data?.items],
  );
  const selectedPromptVersion = draftQuery.data?.versions.find(
    (version) => version.id === selectedPromptVersionId,
  );
  const candidateWasEdited =
    Boolean(selectedPromptVersion?.content) &&
    candidatePrompt !== selectedPromptVersion?.content;
  const promptMetadata = getPromptMetadata(selectedPromptVersion?.metadata);
  const editorPrompt = draftId ? candidatePrompt : prompt;
  const promptEditorLocked = Boolean(
    draftId &&
    (isOptimizingDraft ||
      pendingDraftOptimizationJobId ||
      draftOptimizationActive),
  );
  const revisionPromptVersion = revisionDraftQuery.data?.versions.find(
    (version) => version.id === revisionDraftQuery.data?.currentVersionId,
  );
  const revisionPromptWasEdited =
    Boolean(revisionPromptVersion?.content) &&
    revisionInstruction !== revisionPromptVersion?.content;
  const revisionPromptMetadata = getPromptMetadata(
    revisionPromptVersion?.metadata,
  );
  const revisionEditorLocked =
    isOptimizingRevision ||
    Boolean(pendingRevisionOptimizationJobId) ||
    revisionOptimizationActive;

  /** Creates a resumable Prompt review session before any generation call. */
  const startPromptReview = async (value: string) => {
    if (!value.trim()) return false;
    setIsCreatingDraft(true);
    try {
      const draft = await createAnimationPromptDraft({
        prompt: value,
        idempotencyKey: crypto.randomUUID(),
      });
      const original = draft.versions.find(
        (version) => version.source === "ORIGINAL",
      );
      setDraftId(draft.id);
      appliedDraftVersion.current = original?.id ?? null;
      setSelectedPromptVersionId(original?.id ?? null);
      setCandidatePrompt(original?.content ?? value.trim());
      setIsOptimizingDraft(true);
      const queuedDraft = await optimizeAnimationPromptDraft({
        draftId: draft.id,
        candidatePrompt: original?.content ?? value.trim(),
        idempotencyKey: crypto.randomUUID(),
      });
      setPendingDraftOptimizationJobId(
        queuedDraft.optimizationJobs.at(-1)?.id ?? null,
      );
      toast({ title: "Prompt review started" });
      return true;
    } catch (error) {
      toast({
        title: "Unable to start prompt review",
        description: getErrorMessage(error),
        variant: "destructive",
      });
      return false;
    } finally {
      setIsCreatingDraft(false);
      setIsOptimizingDraft(false);
    }
  };

  /** Optimizes the exact text currently visible in the editable candidate. */
  const handleOptimizeDraft = async () => {
    if (!draftId || !candidatePrompt.trim()) return;
    setIsOptimizingDraft(true);
    try {
      const queuedDraft = await optimizeAnimationPromptDraft({
        draftId,
        candidatePrompt,
        idempotencyKey: crypto.randomUUID(),
      });
      setPendingDraftOptimizationJobId(
        queuedDraft.optimizationJobs.at(-1)?.id ?? null,
      );
      await draftQuery.refetch();
    } catch (error) {
      toast({
        title: "Prompt optimization failed",
        description: getErrorMessage(error),
        variant: "destructive",
      });
    } finally {
      setIsOptimizingDraft(false);
    }
  };

  /** Cancels the active optimizer without discarding the editable Draft. */
  const handleCancelPromptOptimization = async () => {
    const activeJob = draftQuery.data?.optimizationJobs.find((job) =>
      ["QUEUED", "RUNNING"].includes(job.status),
    );
    if (!activeJob) return;
    await cancelPromptOptimization({ jobId: activeJob.id });
    await draftQuery.refetch();
  };

  /** Queues one approved Draft and resets the shared Prompt workspace. */
  const approveDraftCandidate = async (
    targetDraftId: string,
    approvedPrompt: string,
  ) => {
    const run = await approveAnimationPromptDraft({
      draftId: targetDraftId,
      candidatePrompt: approvedPrompt,
      idempotencyKey: crypto.randomUUID(),
    });
    setSelectedRunId(run.id);
    setDraftId(null);
    setCandidatePrompt("");
    setSelectedPromptVersionId(null);
    setPendingDraftOptimizationJobId(null);
    setPrompt("");
    setRevisionInstruction("");
    appliedDraftVersion.current = null;
    await runsQuery.refetch();
    toast({ title: "Prompt approved and animation queued" });
  };

  /** Freezes the reviewed Prompt and creates the formal generation Run. */
  const handleApproveDraft = async () => {
    if (!draftId || !candidatePrompt.trim()) return;
    setIsApprovingDraft(true);
    try {
      await approveDraftCandidate(draftId, candidatePrompt);
    } catch (error) {
      toast({
        title: "Unable to approve prompt",
        description: getErrorMessage(error),
        variant: "destructive",
      });
    } finally {
      setIsApprovingDraft(false);
    }
  };

  /** Directly approves the initial text when the user skips AI optimization. */
  const handleGenerateInitialPrompt = async () => {
    const initialPrompt = prompt.trim();
    if (!initialPrompt) return;
    setIsCreatingDraft(true);
    setIsApprovingDraft(true);
    try {
      const draft = await createAnimationPromptDraft({
        prompt: initialPrompt,
        idempotencyKey: crypto.randomUUID(),
      });
      const original = draft.versions.find(
        (version) => version.source === "ORIGINAL",
      );
      const approvedPrompt = original?.content ?? initialPrompt;
      setDraftId(draft.id);
      setCandidatePrompt(approvedPrompt);
      setSelectedPromptVersionId(original?.id ?? null);
      appliedDraftVersion.current = original?.id ?? null;
      await approveDraftCandidate(draft.id, approvedPrompt);
    } catch (error) {
      toast({
        title: "Unable to generate animation",
        description: getErrorMessage(error),
        variant: "destructive",
      });
    } finally {
      setIsCreatingDraft(false);
      setIsApprovingDraft(false);
    }
  };

  /** Requests cooperative cancellation for the selected run. */
  const handleCancel = async () => {
    if (!activeRunId) return;
    await cancelAgentRun({ runId: activeRunId });
    await Promise.all([runsQuery.refetch(), detailQuery.refetch()]);
  };

  /** Creates a new child run while preserving the selected run's history. */
  const handleRetry = async () => {
    if (!activeRunId) return;
    const run = await retryAgentRun({
      runId: activeRunId,
      idempotencyKey: crypto.randomUUID(),
    });
    setSelectedRunId(run.id);
    await runsQuery.refetch();
  };

  /** Creates the hidden Revision Draft only when the user takes an action. */
  const ensureRevisionDraft = async () => {
    if (!activeRunId || !revisionInstruction.trim()) return null;
    if (revisionDraftId && revisionSourceRunId === activeRunId) {
      return revisionDraftId;
    }
    const draft = await createAnimationPromptDraft({
      prompt: revisionInstruction,
      sourceRunId: activeRunId,
      idempotencyKey: crypto.randomUUID(),
    });
    setRevisionDraftId(draft.id);
    setRevisionSourceRunId(activeRunId);
    appliedRevisionDraftVersion.current = draft.currentVersionId;
    return draft.id;
  };

  /** Optimizes the visible adjustment only after an explicit button click. */
  const handleOptimizeRevision = async () => {
    if (!revisionInstruction.trim()) return;
    setIsOptimizingRevision(true);
    try {
      const targetDraftId = await ensureRevisionDraft();
      if (!targetDraftId) return;
      const queuedDraft = await optimizeAnimationPromptDraft({
        draftId: targetDraftId,
        candidatePrompt: revisionInstruction,
        idempotencyKey: crypto.randomUUID(),
      });
      setPendingRevisionOptimizationJobId(
        queuedDraft.optimizationJobs.at(-1)?.id ?? null,
      );
    } catch (error) {
      toast({
        title: "Adjustment optimization failed",
        description: getErrorMessage(error),
        variant: "destructive",
      });
    } finally {
      setIsOptimizingRevision(false);
    }
  };

  /** Cancels the active adjustment optimizer while retaining the Draft. */
  const handleCancelRevisionOptimization = async () => {
    const activeJob = revisionDraftQuery.data?.optimizationJobs.find((job) =>
      ["QUEUED", "RUNNING"].includes(job.status),
    );
    if (!activeJob) return;
    await cancelPromptOptimization({ jobId: activeJob.id });
    await revisionDraftQuery.refetch();
  };

  /** Approves the exact adjustment shown in the Dialog and creates a child Run. */
  const handleRevise = async () => {
    if (!revisionInstruction.trim()) return;
    setIsRevising(true);
    try {
      const targetDraftId = await ensureRevisionDraft();
      if (!targetDraftId) return;
      const run = await approveAnimationPromptDraft({
        draftId: targetDraftId,
        candidatePrompt: revisionInstruction,
        idempotencyKey: crypto.randomUUID(),
      });
      setSelectedRunId(run.id);
      setRevisionDialogOpen(false);
      setRevisionInstruction("");
      setRevisionDraftId(null);
      setRevisionSourceRunId(null);
      setPendingRevisionOptimizationJobId(null);
      appliedRevisionDraftVersion.current = null;
      await runsQuery.refetch();
      toast({ title: "Adjustment approved and animation queued" });
    } catch (error) {
      toast({
        title: "Unable to create revision",
        description: getErrorMessage(error),
        variant: "destructive",
      });
    } finally {
      setIsRevising(false);
    }
  };

  /** Preserves an unfinished Dialog Draft only while refining the same Run. */
  const handleRevisionDialogOpenChange = (open: boolean) => {
    if (open && revisionSourceRunId && revisionSourceRunId !== activeRunId) {
      setRevisionInstruction("");
      setRevisionDraftId(null);
      setRevisionSourceRunId(null);
      setPendingRevisionOptimizationJobId(null);
      appliedRevisionDraftVersion.current = null;
    }
    setRevisionDialogOpen(open);
  };

  /** Creates a bounded dual-format export for the selected animation. */
  const handleCreateVideo = async () => {
    if (!activeRunId) return;
    setIsCreatingVideo(true);
    try {
      await createAnimationVideo({
        runId: activeRunId,
        durationSeconds: videoDuration,
        resolution: videoResolution,
        idempotencyKey: crypto.randomUUID(),
      });
      await videoJobsQuery.refetch();
      toast({ title: "Video export queued" });
    } catch (error) {
      toast({
        title: "Unable to create video",
        description: getErrorMessage(error),
        variant: "destructive",
      });
    } finally {
      setIsCreatingVideo(false);
    }
  };

  /** Cancels one owned export and refreshes its durable state. */
  const handleCancelVideo = async (jobId: string) => {
    await cancelAnimationVideo({ jobId });
    await videoJobsQuery.refetch();
  };

  /** Creates a child export job from a retained failed snapshot. */
  const handleRetryVideo = async (jobId: string) => {
    await retryAnimationVideo({ jobId, idempotencyKey: crypto.randomUUID() });
    await videoJobsQuery.refetch();
  };

  /** Deletes one export's objects while retaining its metrics row. */
  const handleDeleteVideo = async (jobId: string) => {
    await deleteAnimationVideo({ jobId });
    await videoJobsQuery.refetch();
  };

  /** Deletes only the selected validated animation artifact. */
  const handleDeleteArtifact = async () => {
    if (!activeRunId) return;
    await deleteAnimationArtifact({ runId: activeRunId });
    await Promise.all([detailQuery.refetch(), threadQuery.refetch()]);
  };

  const detail = detailQuery.data;
  const isActive = detail ? !isTerminalStatus(detail.status) : false;

  return (
    <div className="mx-auto grid max-w-7xl gap-6 px-4 py-8 lg:grid-cols-[320px_minmax(0,1fr)] lg:px-8">
      <aside className="space-y-4">
        <div>
          <h1 className="text-2xl font-semibold">Animation Agent</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Durable generation with validation, repair, and cost tracking.
          </p>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Recent runs</h2>
            <Button
              variant="ghost"
              size="sm"
              title="Refresh runs"
              onClick={() => runsQuery.refetch()}
            >
              <RefreshCw />
            </Button>
          </div>
          {runsQuery.data?.map((run) => (
            <button
              key={run.id}
              type="button"
              className={cn(
                "hover:bg-accent w-full border px-3 py-3 text-left",
                activeRunId === run.id && "border-primary bg-accent",
              )}
              onClick={() => setSelectedRunId(run.id)}
            >
              <div className="flex items-center justify-between gap-3">
                <StatusLabel status={run.status} />
                <span className="text-muted-foreground text-xs">
                  {formatCost(run.actualCostMicros)}
                </span>
              </div>
              <p className="text-muted-foreground mt-2 text-xs">
                {run.mode} · {run.createdAt.toLocaleString()}
              </p>
            </button>
          ))}
          {!runsQuery.isLoading && !runsQuery.data?.length && (
            <p className="text-muted-foreground border p-4 text-sm">
              No runs yet.
            </p>
          )}
        </div>
        {threadNodes.length > 0 && (
          <div className="space-y-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <GitBranch className="h-4 w-4" /> Version thread
            </h2>
            <div className="border py-2">
              {threadNodes.map(({ run, depth }) => (
                <button
                  key={run.id}
                  type="button"
                  className={cn(
                    "hover:bg-accent flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs",
                    activeRunId === run.id && "bg-accent font-medium",
                  )}
                  style={{ paddingLeft: `${12 + depth * 18}px` }}
                  onClick={() => setSelectedRunId(run.id)}
                >
                  <span className="min-w-0 truncate">
                    {run.mode} · {run.id.slice(0, 8)}
                  </span>
                  <span className="text-muted-foreground shrink-0">
                    {run.status}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </aside>

      <main className="min-w-0 space-y-6">
        <section className="space-y-5 border-b pb-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">
                {draftId ? "Prompt review" : "Create animation"}
              </h2>
              <p className="text-muted-foreground mt-1 text-sm">
                {!draftId
                  ? "Write once, then optimize or generate from the same workspace."
                  : draftQuery.data?.mode === "REVISE"
                    ? "Review the requested change before creating a child version."
                    : "Approve the exact text that the generation model will receive."}
              </p>
            </div>
            {draftId && (
              <StatusLabel
                status={promptEditorLocked ? "OPTIMIZING" : "AWAITING APPROVAL"}
              />
            )}
          </div>
          <div className="space-y-4">
            {draftId && (
              <Accordion type="single" collapsible className="border px-4">
                <AccordionItem value="prompt-history" className="border-0">
                  <AccordionTrigger className="py-3">
                    <span className="flex min-w-0 items-center gap-2">
                      <Clock3 className="h-4 w-4 shrink-0" />
                      <span className="truncate">Prompt history</span>
                      <span className="text-muted-foreground text-xs font-normal">
                        {draftQuery.data?.versions.length ?? 0} versions
                      </span>
                    </span>
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="space-y-1 border-t pt-2">
                      {draftQuery.data?.versions.map((version) => {
                        const isSelected =
                          version.id === selectedPromptVersionId;
                        return (
                          <button
                            key={version.id}
                            type="button"
                            disabled={!version.content}
                            className={cn(
                              "hover:bg-accent flex w-full min-w-0 items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                              isSelected && "bg-accent font-medium",
                            )}
                            onClick={() => {
                              if (!version.content) return;
                              setSelectedPromptVersionId(version.id);
                              setCandidatePrompt(version.content);
                            }}
                          >
                            <span className="min-w-0 truncate">
                              {version.sequence}.{" "}
                              {getPromptVersionLabel(version.source)}
                            </span>
                            <span className="text-muted-foreground shrink-0">
                              {version.score !== null
                                ? `${version.score}/100`
                                : version.createdAt.toLocaleTimeString()}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            )}
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="animation-prompt">Prompt</Label>
                {draftId && (
                  <span className="text-muted-foreground text-xs">
                    {candidateWasEdited
                      ? "Edited · score no longer applies"
                      : selectedPromptVersion?.score !== null &&
                          selectedPromptVersion?.score !== undefined
                        ? `${selectedPromptVersion.score}/100`
                        : "Not scored"}
                  </span>
                )}
              </div>
              <div
                className={cn(
                  "relative rounded-md",
                  promptEditorLocked && "prompt-glass-active",
                )}
              >
                {promptEditorLocked && (
                  <div className="prompt-glass-overlay" aria-hidden="true" />
                )}
                <Textarea
                  id="animation-prompt"
                  className={cn(
                    "relative z-10 min-h-[220px] bg-transparent read-only:cursor-wait",
                    promptEditorLocked && "border-transparent",
                  )}
                  rows={11}
                  value={editorPrompt}
                  readOnly={promptEditorLocked}
                  aria-busy={promptEditorLocked}
                  maxLength={
                    draftId && draftQuery.data?.mode === "REVISE"
                      ? 4_000
                      : 8_000
                  }
                  placeholder="Create a neon loading indicator with a calm pulse and accessible reduced-motion behavior."
                  onChange={(event) => {
                    if (draftId) {
                      setCandidatePrompt(event.currentTarget.value);
                    } else {
                      setPrompt(event.currentTarget.value);
                    }
                  }}
                />
              </div>
              {promptEditorLocked && (
                <p
                  className="text-muted-foreground flex items-center gap-2 text-sm"
                  aria-live="polite"
                >
                  <Loader2 className="h-4 w-4 animate-spin" />
                  AI is optimizing your prompt...
                </p>
              )}
              {draftId && !candidateWasEdited && promptMetadata && (
                <div className="bg-muted/50 space-y-2 p-3 text-xs">
                  {promptMetadata.rationale && (
                    <p>{promptMetadata.rationale}</p>
                  )}
                  {promptMetadata.missingConstraints.length > 0 && (
                    <p className="text-muted-foreground">
                      Missing constraints:{" "}
                      {promptMetadata.missingConstraints.join(", ")}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
          {draftQuery.data?.optimizationJobs.at(-1)?.errorMessage && (
            <p className="text-destructive text-sm">
              {draftQuery.data.optimizationJobs.at(-1)?.errorMessage}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              {draftOptimizationActive && (
                <Button
                  variant="outline"
                  onClick={handleCancelPromptOptimization}
                >
                  <Square /> Cancel optimization
                </Button>
              )}
            </div>
            <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
              <Button
                className="w-full px-3 sm:w-auto sm:px-4"
                variant="outline"
                disabled={
                  draftOptimizationActive ||
                  isOptimizingDraft ||
                  isCreatingDraft ||
                  !editorPrompt.trim()
                }
                onClick={() =>
                  draftId ? handleOptimizeDraft() : startPromptReview(prompt)
                }
              >
                {isCreatingDraft ||
                isOptimizingDraft ||
                draftOptimizationActive ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <WandSparkles />
                )}
                <span className="sm:hidden">Optimize</span>
                <span className="hidden sm:inline">
                  {draftId ? "Optimize again" : "Optimize prompt"}
                </span>
              </Button>
              <Button
                className="w-full px-3 sm:w-auto sm:px-4"
                disabled={
                  draftOptimizationActive ||
                  isCreatingDraft ||
                  isApprovingDraft ||
                  !editorPrompt.trim()
                }
                onClick={
                  draftId ? handleApproveDraft : handleGenerateInitialPrompt
                }
              >
                {isCreatingDraft || isApprovingDraft ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <CheckCircle2 />
                )}
                <span className="sm:hidden">Generate</span>
                <span className="hidden sm:inline">
                  {draftId ? "Approve and generate" : "Generate animation"}
                </span>
              </Button>
            </div>
          </div>
        </section>
        {detail && (
          <>
            <section className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
              <div>
                <div className="flex items-center gap-3">
                  <StatusLabel status={detail.status} />
                  <span className="bg-muted px-2 py-1 text-xs font-medium">
                    {detail.mode}
                  </span>
                  <span className="text-muted-foreground font-mono text-xs">
                    {detail.id}
                  </span>
                </div>
                <p className="text-muted-foreground mt-2 text-sm">
                  {formatCost(detail.actualCostMicros)} used of{" "}
                  {formatCost(detail.reservedCostMicros)} reserved
                </p>
              </div>
              <div className="flex gap-2">
                {isActive && (
                  <Button variant="outline" onClick={handleCancel}>
                    <Square /> Cancel
                  </Button>
                )}
                {isTerminalStatus(detail.status) &&
                  detail.status !== "SUCCEEDED" && (
                    <Button variant="outline" onClick={handleRetry}>
                      <RefreshCw /> Retry
                    </Button>
                  )}
                {detail.artifact && (
                  <Button
                    variant="ghost"
                    title="Delete artifact"
                    onClick={handleDeleteArtifact}
                  >
                    <Trash2 />
                  </Button>
                )}
              </div>
            </section>

            <section>
              <h2 className="mb-3 text-sm font-semibold">Execution timeline</h2>
              <div className="grid gap-2 sm:grid-cols-5">
                {detail.steps.map((step) => (
                  <div key={step.id} className="border p-3">
                    <div className="flex items-center gap-2">
                      <StepIcon status={step.status} />
                      <span className="text-sm font-medium">{step.kind}</span>
                    </div>
                    <p className="text-muted-foreground mt-2 text-xs">
                      {step.attemptCount} attempt
                      {step.attemptCount === 1 ? "" : "s"}
                    </p>
                    {step.errorMessage && (
                      <p className="text-destructive mt-2 text-xs">
                        {step.errorMessage}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {(detail.originalPrompt ||
              detail.approvedPrompt ||
              detail.optimizedPrompt) && (
              <section className="grid gap-4 border-y py-5 md:grid-cols-2">
                <PromptPanel
                  title={
                    detail.mode === "REVISE"
                      ? "Adjustment instruction"
                      : "Original prompt"
                  }
                  value={detail.originalPrompt}
                />
                <PromptPanel
                  title="Approved prompt"
                  value={detail.approvedPrompt ?? detail.optimizedPrompt}
                />
              </section>
            )}

            {detail.errorMessage && (
              <div className="border-destructive/40 bg-destructive/5 flex gap-3 border p-4">
                <AlertTriangle className="text-destructive mt-0.5" />
                <div>
                  <p className="font-medium">{detail.errorCategory}</p>
                  <p className="text-muted-foreground text-sm">
                    {detail.errorMessage}
                  </p>
                </div>
              </div>
            )}

            {detail.artifact && srcDoc && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-semibold">{detail.artifact.title}</h2>
                    <p className="text-muted-foreground text-sm">
                      {detail.artifact.explanation}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Dialog
                      open={revisionDialogOpen}
                      onOpenChange={handleRevisionDialogOpenChange}
                    >
                      <DialogTrigger asChild>
                        <Button variant="outline">
                          <WandSparkles /> Refine
                        </Button>
                      </DialogTrigger>
                      <DialogContent className="sm:max-w-2xl">
                        <DialogHeader>
                          <DialogTitle>Refine animation</DialogTitle>
                          <DialogDescription>
                            Create an immutable branch from this validated
                            version.
                          </DialogDescription>
                        </DialogHeader>
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Label htmlFor="revision-instruction">Prompt</Label>
                            {revisionDraftId && (
                              <span className="text-muted-foreground text-xs">
                                {revisionPromptWasEdited
                                  ? "Edited · score no longer applies"
                                  : revisionPromptVersion?.score !== null &&
                                      revisionPromptVersion?.score !== undefined
                                    ? `${revisionPromptVersion.score}/100`
                                    : "Not scored"}
                              </span>
                            )}
                          </div>
                          <div
                            className={cn(
                              "relative rounded-md",
                              revisionEditorLocked && "prompt-glass-active",
                            )}
                          >
                            {revisionEditorLocked && (
                              <div
                                className="prompt-glass-overlay"
                                aria-hidden="true"
                              />
                            )}
                            <Textarea
                              id="revision-instruction"
                              className={cn(
                                "relative z-10 min-h-[220px] bg-transparent read-only:cursor-wait",
                                revisionEditorLocked && "border-transparent",
                              )}
                              rows={11}
                              value={revisionInstruction}
                              readOnly={revisionEditorLocked}
                              aria-busy={revisionEditorLocked}
                              maxLength={4_000}
                              placeholder="Change the animation to blue and slow it down."
                              onChange={(event) =>
                                setRevisionInstruction(
                                  event.currentTarget.value,
                                )
                              }
                            />
                          </div>
                          {revisionEditorLocked && (
                            <p
                              className="text-muted-foreground flex items-center gap-2 text-sm"
                              aria-live="polite"
                            >
                              <Loader2 className="h-4 w-4 animate-spin" />
                              AI is optimizing your prompt...
                            </p>
                          )}
                          {revisionDraftId &&
                            !revisionPromptWasEdited &&
                            revisionPromptMetadata && (
                              <div className="bg-muted/50 space-y-2 p-3 text-xs">
                                {revisionPromptMetadata.rationale && (
                                  <p>{revisionPromptMetadata.rationale}</p>
                                )}
                                {revisionPromptMetadata.missingConstraints
                                  .length > 0 && (
                                  <p className="text-muted-foreground">
                                    Missing constraints:{" "}
                                    {revisionPromptMetadata.missingConstraints.join(
                                      ", ",
                                    )}
                                  </p>
                                )}
                              </div>
                            )}
                          {revisionDraftQuery.data?.optimizationJobs.at(-1)
                            ?.errorMessage && (
                            <p className="text-destructive text-sm">
                              {
                                revisionDraftQuery.data.optimizationJobs.at(-1)
                                  ?.errorMessage
                              }
                            </p>
                          )}
                        </div>
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="w-full sm:w-auto">
                            {revisionOptimizationActive && (
                              <Button
                                className="w-full sm:w-auto"
                                variant="outline"
                                onClick={handleCancelRevisionOptimization}
                              >
                                <Square /> Cancel optimization
                              </Button>
                            )}
                          </div>
                          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
                            <Button
                              variant="outline"
                              disabled={
                                revisionEditorLocked ||
                                isRevising ||
                                !revisionInstruction.trim()
                              }
                              onClick={handleOptimizeRevision}
                            >
                              {isOptimizingRevision ||
                              revisionOptimizationActive ? (
                                <Loader2 className="animate-spin" />
                              ) : (
                                <WandSparkles />
                              )}
                              Optimize
                            </Button>
                            <Button
                              disabled={
                                revisionEditorLocked ||
                                isRevising ||
                                !revisionInstruction.trim()
                              }
                              onClick={handleRevise}
                            >
                              {isRevising ? (
                                <Loader2 className="animate-spin" />
                              ) : (
                                <GitBranch />
                              )}
                              Review adjustment
                            </Button>
                          </div>
                        </div>
                      </DialogContent>
                    </Dialog>
                    <Dialog
                      open={videoPanelOpen}
                      onOpenChange={setVideoPanelOpen}
                    >
                      <DialogTrigger asChild>
                        <Button variant="outline">
                          <Film /> Export video
                        </Button>
                      </DialogTrigger>
                      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
                        <DialogHeader>
                          <DialogTitle>Export video</DialogTitle>
                          <DialogDescription>
                            Choose capture settings, generate both formats, and
                            manage previous exports here.
                          </DialogDescription>
                        </DialogHeader>
                        <VideoExportPanel
                          jobs={videoJobsQuery.data ?? []}
                          duration={videoDuration}
                          resolution={videoResolution}
                          isCreating={isCreatingVideo}
                          onDurationChange={setVideoDuration}
                          onResolutionChange={setVideoResolution}
                          onCreate={handleCreateVideo}
                          onCancel={handleCancelVideo}
                          onRetry={handleRetryVideo}
                          onDelete={handleDeleteVideo}
                        />
                      </DialogContent>
                    </Dialog>
                    <Button
                      variant="outline"
                      onClick={() => copyArtifact(detail.artifact!)}
                    >
                      <Clipboard /> Copy code
                    </Button>
                  </div>
                </div>
                <iframe
                  title={detail.artifact.title}
                  sandbox="allow-scripts"
                  srcDoc={srcDoc}
                  className="bg-background aspect-video w-full border"
                />
                <div className="grid gap-4 lg:grid-cols-3">
                  <CodePanel title="HTML" value={detail.artifact.html} />
                  <CodePanel title="CSS" value={detail.artifact.css} />
                  <CodePanel
                    title="JavaScript"
                    value={detail.artifact.javascript}
                  />
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

/** Renders a compact status label for lists and run headers. */
function StatusLabel({ status }: { status: string }) {
  return (
    <span className="bg-muted inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium">
      {isTerminalStatus(status) ? (
        <CheckCircle2 className="h-3.5 w-3.5" />
      ) : (
        <Clock3 className="h-3.5 w-3.5" />
      )}
      {status}
    </span>
  );
}

/** Renders the current state icon for one workflow step. */
function StepIcon({ status }: { status: string }) {
  if (status === "RUNNING") return <Loader2 className="h-4 w-4 animate-spin" />;
  if (status === "SUCCEEDED" || status === "SKIPPED")
    return <CheckCircle2 className="h-4 w-4 text-emerald-600" />;
  if (status === "FAILED" || status === "CANCELLED")
    return <AlertTriangle className="text-destructive h-4 w-4" />;
  return <Play className="text-muted-foreground h-4 w-4" />;
}

/** Displays one prompt without placing panels inside decorative cards. */
function PromptPanel({
  title,
  value,
}: {
  title: string;
  value: string | null;
}) {
  return (
    <div>
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="text-muted-foreground mt-2 whitespace-pre-wrap text-sm">
        {value ?? "Not available yet or removed by retention policy."}
      </p>
    </div>
  );
}

/** Displays validated source in a stable scrollable region. */
function CodePanel({ title, value }: { title: string; value: string }) {
  return (
    <div className="min-w-0 border">
      <div className="border-b px-3 py-2 text-xs font-semibold">{title}</div>
      <pre className="max-h-72 overflow-auto p-3 text-xs">
        <code>{value}</code>
      </pre>
    </div>
  );
}

/** Renders bounded export controls, real stage progress, and retained history. */
function VideoExportPanel({
  jobs,
  duration,
  resolution,
  isCreating,
  onDurationChange,
  onResolutionChange,
  onCreate,
  onCancel,
  onRetry,
  onDelete,
}: {
  jobs: AnimationVideoJobView[];
  duration: 3 | 5 | 10;
  resolution: "HD_720" | "FULL_HD_1080";
  isCreating: boolean;
  onDurationChange: (duration: 3 | 5 | 10) => void;
  onResolutionChange: (resolution: "HD_720" | "FULL_HD_1080") => void;
  onCreate: () => Promise<void>;
  onCancel: (jobId: string) => Promise<void>;
  onRetry: (jobId: string) => Promise<void>;
  onDelete: (jobId: string) => Promise<void>;
}) {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 border-y py-4 sm:grid-cols-2 lg:grid-cols-[auto_auto_minmax(0,1fr)] lg:items-end">
        <div className="space-y-2">
          <Label>Duration</Label>
          <div className="inline-flex border p-1">
            {([3, 5, 10] as const).map((seconds) => (
              <Button
                key={seconds}
                size="sm"
                variant={duration === seconds ? "secondary" : "ghost"}
                onClick={() => onDurationChange(seconds)}
              >
                {seconds}s
              </Button>
            ))}
          </div>
        </div>
        <div className="space-y-2">
          <Label>Resolution</Label>
          <div className="inline-flex border p-1">
            {(["HD_720", "FULL_HD_1080"] as const).map((value) => (
              <Button
                key={value}
                size="sm"
                variant={resolution === value ? "secondary" : "ghost"}
                onClick={() => onResolutionChange(value)}
              >
                {value === "HD_720" ? "720p" : "1080p"}
              </Button>
            ))}
          </div>
        </div>
        <Button
          className="w-full sm:col-span-2 lg:col-span-1 lg:w-auto lg:justify-self-end"
          disabled={
            isCreating || jobs.some((job) => !isTerminalVideoStatus(job.status))
          }
          onClick={onCreate}
        >
          {isCreating ? <Loader2 className="animate-spin" /> : <Film />}
          Generate MP4 + WebM
        </Button>
      </div>
      <div className="space-y-3">
        {jobs.map((job) => (
          <div key={job.id} className="space-y-3 border p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">
                  {job.status} · {job.progress}%
                </p>
                <p className="text-muted-foreground mt-1 text-xs">
                  {job.durationSeconds}s ·{" "}
                  {job.resolution === "HD_720" ? "720p" : "1080p"} · expires{" "}
                  {job.expiresAt.toLocaleString()}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {!isTerminalVideoStatus(job.status) && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onCancel(job.id)}
                  >
                    <Square /> Cancel
                  </Button>
                )}
                {(job.status === "FAILED" || job.status === "CANCELLED") && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onRetry(job.id)}
                  >
                    <RefreshCw /> Retry
                  </Button>
                )}
                {job.assets.map((asset) => (
                  <Button
                    key={asset.id}
                    size="sm"
                    variant="outline"
                    onClick={() => void downloadVideoAsset(asset)}
                  >
                    <Download /> {asset.format}
                  </Button>
                ))}
                {isTerminalVideoStatus(job.status) && !job.deletedAt && (
                  <Button
                    size="icon"
                    variant="ghost"
                    title="Delete video files"
                    onClick={() => onDelete(job.id)}
                  >
                    <Trash2 />
                  </Button>
                )}
              </div>
            </div>
            <div
              className="bg-muted h-2 overflow-hidden"
              aria-label={`Video progress ${job.progress}%`}
            >
              <div
                className="bg-primary h-full transition-[width] duration-300"
                style={{ width: `${job.progress}%` }}
              />
            </div>
            {job.errorMessage && (
              <p className="text-destructive text-xs">{job.errorMessage}</p>
            )}
          </div>
        ))}
        {!jobs.length && (
          <p className="text-muted-foreground border p-4 text-sm">
            No video exports yet.
          </p>
        )}
      </div>
    </div>
  );
}

/** Copies a complete standalone document assembled from validated fields. */
async function copyArtifact(artifact: {
  html: string;
  css: string;
  javascript: string;
}) {
  await navigator.clipboard.writeText(buildAnimationSrcDoc(artifact));
  toast({ title: "Animation code copied" });
}

/** Downloads an authorized asset through Wasp's authenticated API client. */
async function downloadVideoAsset(asset: {
  id: string;
  format: "MP4" | "WEBM";
}): Promise<void> {
  try {
    const { url } = await createAnimationVideoDownloadUrl({
      assetId: asset.id,
    });
    const link = document.createElement("a");
    link.href = `${waspClientConfig.apiUrl}${url}`;
    link.click();
  } catch (error) {
    toast({
      title: "Unable to download video",
      description: getErrorMessage(error),
      variant: "destructive",
    });
  }
}

/** Identifies states that no longer require polling for workflow progress. */
function isTerminalStatus(status: string): boolean {
  return (
    status === "SUCCEEDED" || status === "FAILED" || status === "CANCELLED"
  );
}

/** Identifies video states that no longer require two-second polling. */
function isTerminalVideoStatus(status: string): boolean {
  return (
    status === "SUCCEEDED" || status === "FAILED" || status === "CANCELLED"
  );
}

/** Narrows optimizer metadata for score explanations in the review workspace. */
function getPromptMetadata(metadata: SerializableJson | null | undefined): {
  rationale: string | null;
  missingConstraints: string[];
} | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata))
    return null;
  const rationale =
    typeof metadata.rationale === "string" ? metadata.rationale : null;
  const missingConstraints = Array.isArray(metadata.missingConstraints)
    ? metadata.missingConstraints.filter(
        (item): item is string => typeof item === "string",
      )
    : [];
  return { rationale, missingConstraints };
}

/** Gives each immutable prompt version a compact label in the history picker. */
function getPromptVersionLabel(source: string): string {
  if (source === "AI_OPTIMIZED") return "AI optimized";
  if (source === "USER_EDIT") return "Manual edit";
  return "Original";
}

/** Formats integer micro-currency units for compact runtime displays. */
function formatCost(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(4)}`;
}

/** Produces a stable user-facing message from operation failures. */
function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Unexpected operation failure";
}
