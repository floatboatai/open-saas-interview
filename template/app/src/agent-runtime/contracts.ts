export type AgentRunStatus =
  | "QUEUED"
  | "RUNNING"
  | "VALIDATING"
  | "REPAIRING"
  | "SUCCEEDED"
  | "FAILED"
  | "CANCELLED";

/** Distinguishes initial generation runs from artifact-based revisions. */
export type AgentRunMode = "GENERATE" | "REVISE";

export type AgentStepKind =
  | "OPTIMIZE"
  | "GENERATE"
  | "VALIDATE"
  | "REPAIR"
  | "FINALIZE";

export type AgentStepStatus =
  | "PENDING"
  | "RUNNING"
  | "SUCCEEDED"
  | "FAILED"
  | "SKIPPED"
  | "CANCELLED";

export type AlertSeverity = "INFO" | "WARNING" | "CRITICAL";

export type SerializableJson =
  | string
  | number
  | boolean
  | null
  | SerializableJson[]
  | { [key: string]: SerializableJson };

export type AgentRunSummary = {
  id: string;
  parentRunId: string | null;
  mode: AgentRunMode;
  threadId: string;
  status: AgentRunStatus;
  currentStep: AgentStepKind | null;
  optimizePrompt: boolean;
  optimizedPromptScore: number | null;
  reservedCostMicros: number;
  actualCostMicros: number;
  errorCategory: string | null;
  errorMessage: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  cancelRequestedAt: Date | null;
  hasArtifact: boolean;
};

/** Returns a cursor-paginated slice of one animation version thread. */
export type AgentRunThread = {
  items: AgentRunSummary[];
  nextCursor: string | null;
};

export type AgentStepView = {
  id: string;
  kind: AgentStepKind;
  sequence: number;
  status: AgentStepStatus;
  attemptCount: number;
  errorCategory: string | null;
  errorMessage: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
};

export type AiInvocationView = {
  id: string;
  stepId: string | null;
  promptOptimizationJobId: string | null;
  provider: string;
  model: string;
  attempt: number;
  durationMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  costMicros: number;
  schemaValid: boolean | null;
  errorCategory: string | null;
  errorCode: string | null;
  createdAt: Date;
  finishedAt: Date | null;
};

/** Represents one decrypted prompt candidate visible only to its owner. */
export type PromptVersionView = {
  id: string;
  parentVersionId: string | null;
  sequence: number;
  source: "ORIGINAL" | "USER_EDIT" | "AI_OPTIMIZED";
  content: string | null;
  score: number | null;
  metadata: SerializableJson | null;
  createdAt: Date;
};

/** Represents one durable prompt optimization request. */
export type PromptOptimizationJobView = {
  id: string;
  status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";
  inputVersionId: string;
  outputVersionId: string | null;
  actualCostMicros: number;
  errorCategory: string | null;
  errorMessage: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
};

/** Returns an owned human-in-the-loop prompt review session. */
export type PromptDraftView = {
  id: string;
  mode: AgentRunMode;
  sourceRunId: string | null;
  status: "OPEN" | "APPROVED" | "EXPIRED";
  currentVersionId: string | null;
  approvedVersionId: string | null;
  expiresAt: Date;
  versions: PromptVersionView[];
  optimizationJobs: PromptOptimizationJobView[];
};

/** Represents one downloadable video object without exposing its storage key. */
export type AnimationVideoAssetView = {
  id: string;
  format: "MP4" | "WEBM";
  mimeType: string;
  sizeBytes: number;
  contentHash: string;
};

/** Represents one bounded video export and its progress. */
export type AnimationVideoJobView = {
  id: string;
  parentJobId: string | null;
  status:
    | "QUEUED"
    | "CAPTURING"
    | "TRANSCODING"
    | "UPLOADING"
    | "SUCCEEDED"
    | "FAILED"
    | "CANCELLED";
  progress: number;
  durationSeconds: number;
  actualDurationSeconds: number;
  resolution: "HD_720" | "FULL_HD_1080";
  fps: number;
  errorCategory: string | null;
  errorMessage: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  expiresAt: Date;
  deletedAt: Date | null;
  assets: AnimationVideoAssetView[];
};

export type AnimationArtifactView = {
  id: string;
  title: string;
  html: string;
  css: string;
  javascript: string;
  explanation: string;
  warnings: string[];
  validationReport: SerializableJson;
  createdAt: Date;
};

export type AgentRunDetail = AgentRunSummary & {
  originalPrompt: string | null;
  approvedPrompt: string | null;
  optimizedPrompt: string | null;
  optimizedPromptMetadata: SerializableJson | null;
  steps: AgentStepView[];
  invocations: AiInvocationView[];
  artifact: AnimationArtifactView | null;
};

/** Adds the complete non-sensitive version lineage for administrator diagnosis. */
export type AdminAgentRunDetail = AgentRunDetail & {
  threadVersions: AgentRunSummary[];
};

export type AgentAlertView = {
  id: string;
  type: string;
  severity: AlertSeverity;
  title: string;
  details: SerializableJson | null;
  occurrenceCount: number;
  runId: string | null;
  invocationId: string | null;
  lastSeenAt: Date;
  acknowledgedAt: Date | null;
};

export type AgentMetrics = {
  totalRuns: number;
  succeededRuns: number;
  failedRuns: number;
  successRatePercent: number;
  p95DurationMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostMicros: number;
  retryRatePercent: number;
  queuedRuns: number;
  openAlerts: number;
};

/** Returns non-sensitive Prompt and video workload data for administrators. */
export type AdminAgentWorkloads = {
  promptJobs: Array<{
    id: string;
    draftId: string;
    userId: string;
    mode: AgentRunMode;
    status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";
    attemptCount: number;
    actualCostMicros: number;
    errorCategory: string | null;
    createdAt: Date;
    finishedAt: Date | null;
  }>;
  videoJobs: Array<{
    id: string;
    runId: string;
    userId: string;
    status: AnimationVideoJobView["status"];
    progress: number;
    durationSeconds: number;
    resolution: AnimationVideoJobView["resolution"];
    attemptCount: number;
    storageBytes: number;
    errorCategory: string | null;
    createdAt: Date;
    finishedAt: Date | null;
  }>;
  promptQueued: number;
  promptActive: number;
  videoQueued: number;
  videoActive: number;
  videoSuccessRatePercent: number;
  videoP95DurationMs: number;
  videoStorageBytes: number;
};
