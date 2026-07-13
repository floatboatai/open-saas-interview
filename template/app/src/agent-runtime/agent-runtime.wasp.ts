import { action, api, job, page, query, route, type Spec } from "@wasp.sh/spec";

import { AgentRuntimePage } from "./AgentRuntimePage" with { type: "ref" };
import { AgentRuntimeAdminPage } from "./admin/AgentRuntimeAdminPage" with { type: "ref" };
import {
  detectAgentRuntimeAlerts,
  processAnimationAgentRun,
  processAnimationVideo,
  processPromptOptimization,
  purgeAgentRuntimeSensitiveData,
  reconcileAgentRuns,
} from "./jobs" with { type: "ref" };
import {
  acknowledgeAgentAlert,
  cancelAgentRun,
  deleteAnimationArtifact,
  getAdminAgentRun,
  getAdminAgentRuns,
  getAdminAgentWorkloads,
  getAgentAlerts,
  getAgentMetrics,
  getAgentRun,
  getAgentRunThread,
  getMyAgentRuns,
  retryAgentRun,
  revealAgentRunSensitiveContent,
  revealPromptDraftSensitiveContent,
  reviseAgentRun,
  submitAnimationAgentRun,
} from "./operations" with { type: "ref" };
import {
  approveAnimationPromptDraft,
  cancelPromptOptimization,
  createAnimationPromptDraft,
  getAnimationPromptDraft,
  optimizeAnimationPromptDraft,
} from "./prompt-runtime" with { type: "ref" };
import { downloadAnimationVideo } from "./video-download" with { type: "ref" };
import {
  cancelAnimationVideo,
  createAnimationVideo,
  createAnimationVideoDownloadUrl,
  deleteAnimationVideo,
  getAnimationVideoJobs,
  retryAnimationVideo,
} from "./video-runtime" with { type: "ref" };

const agentEntities = [
  "User",
  "AgentRun",
  "AgentStep",
  "AiInvocation",
  "AnimationArtifact",
  "UsageLedger",
  "Alert",
  "AdminAuditLog",
  "PromptDraft",
  "PromptVersion",
  "PromptOptimizationJob",
  "AnimationVideoJob",
  "AnimationVideoAsset",
  "VideoUsageLedger",
] as const;

// agentRuntimeSpec registers the runtime routes, operations, and PgBoss workers.
export const agentRuntimeSpec: Spec = [
  route(
    "AgentRuntimeRoute",
    "/animations",
    page(AgentRuntimePage, { authRequired: true }),
  ),
  route(
    "AdminAgentRuntimeRoute",
    "/admin/agent-runtime",
    page(AgentRuntimeAdminPage, { authRequired: true }),
  ),
  query(getMyAgentRuns, { entities: [...agentEntities] }),
  query(getAgentRun, { entities: [...agentEntities] }),
  query(getAgentRunThread, { entities: [...agentEntities] }),
  query(getAnimationPromptDraft, { entities: [...agentEntities] }),
  action(createAnimationPromptDraft, { entities: [...agentEntities] }),
  action(optimizeAnimationPromptDraft, { entities: [...agentEntities] }),
  action(approveAnimationPromptDraft, { entities: [...agentEntities] }),
  action(cancelPromptOptimization, { entities: [...agentEntities] }),
  query(getAnimationVideoJobs, { entities: [...agentEntities] }),
  action(createAnimationVideo, { entities: [...agentEntities] }),
  action(cancelAnimationVideo, { entities: [...agentEntities] }),
  action(createAnimationVideoDownloadUrl, { entities: [...agentEntities] }),
  action(retryAnimationVideo, { entities: [...agentEntities] }),
  action(deleteAnimationVideo, { entities: [...agentEntities] }),
  api(
    "ALL",
    "/api/agent-runtime/videos/:assetId/download",
    downloadAnimationVideo,
    { entities: [...agentEntities], auth: false },
  ),
  action(submitAnimationAgentRun, { entities: [...agentEntities] }),
  action(reviseAgentRun, { entities: [...agentEntities] }),
  action(cancelAgentRun, { entities: [...agentEntities] }),
  action(retryAgentRun, { entities: [...agentEntities] }),
  action(deleteAnimationArtifact, { entities: [...agentEntities] }),
  query(getAdminAgentRuns, { entities: [...agentEntities] }),
  query(getAdminAgentRun, { entities: [...agentEntities] }),
  query(getAdminAgentWorkloads, { entities: [...agentEntities] }),
  query(getAgentMetrics, { entities: [...agentEntities] }),
  query(getAgentAlerts, { entities: [...agentEntities] }),
  action(acknowledgeAgentAlert, { entities: [...agentEntities] }),
  action(revealAgentRunSensitiveContent, { entities: [...agentEntities] }),
  action(revealPromptDraftSensitiveContent, { entities: [...agentEntities] }),
  job(processAnimationAgentRun, {
    executor: "PgBoss",
    entities: [...agentEntities],
  }),
  job(processPromptOptimization, {
    executor: "PgBoss",
    entities: [...agentEntities],
  }),
  job(processAnimationVideo, {
    executor: "PgBoss",
    entities: [...agentEntities],
  }),
  job(reconcileAgentRuns, {
    executor: "PgBoss",
    entities: [...agentEntities],
    schedule: { cron: "* * * * *", args: {} },
  }),
  job(detectAgentRuntimeAlerts, {
    executor: "PgBoss",
    entities: [...agentEntities],
    schedule: { cron: "* * * * *", args: {} },
  }),
  job(purgeAgentRuntimeSensitiveData, {
    executor: "PgBoss",
    entities: [...agentEntities],
    schedule: { cron: "15 2 * * *", args: {} },
  }),
];
