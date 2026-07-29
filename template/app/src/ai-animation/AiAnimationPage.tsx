import {
  ArrowRight,
  ChevronDown,
  Download,
  Loader2,
  Play,
  Video,
} from "lucide-react";
import { useState } from "react";
import {
  getHtmlAnimations,
  getVideoExportTasks,
  requestVideoExport,
  useQuery,
} from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Label } from "../client/components/ui/label";
import { Textarea } from "../client/components/ui/textarea";
import { ToastAction } from "../client/components/ui/toast";
import { toast } from "../client/hooks/use-toast";
import { PROMPT_MAX_LENGTH } from "./constants";
import { requestAnimationGeneration } from "./generationRequest";
import { buildPreviewDocument } from "./previewDocument";
import { isArtifactDownloadable } from "./videoArtifact";
import { downloadVideoExport } from "./videoDownloadRequest";
import { EXPORT_POLL_INTERVAL_MS } from "./videoExportConstants";
import {
  EXPORT_FORMATS,
  isExportFormat,
  type ExportFormat,
} from "./videoExportFormat";
import type { ExportTaskSummary } from "./videoExportOwnership";
import {
  canRequestExport,
  EXPORT_STATUS,
  type ExportStatus,
} from "./videoExportStatus";

export function AiAnimationPage() {
  const [prompt, setPrompt] = useState<string>("");
  const [html, setHtml] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);

  const {
    data: animations,
    isLoading: areAnimationsLoading,
    error: animationsError,
    refetch: refetchAnimations,
  } = useQuery(getHtmlAnimations);

  // Export progress is server-driven, so the list polls (C-47). The interval
  // is the imported constant, never a literal written here.
  const { data: exportTasks, refetch: refetchExportTasks } = useQuery(
    getVideoExportTasks,
    undefined,
    { refetchInterval: EXPORT_POLL_INTERVAL_MS },
  );

  const handleGenerate = async () => {
    try {
      setIsGenerating(true);
      setHtml(await requestAnimationGeneration({ prompt }));
      // Bypassing the generated action wrapper (see generationRequest.ts)
      // also bypasses Wasp's entity-based query invalidation.
      await refetchAnimations();
    } catch (err) {
      const statusCode =
        err && typeof err === "object" && "statusCode" in err
          ? err.statusCode
          : undefined;
      if (statusCode === 402) {
        toast({
          title: "⚠️ You are out of credits!",
          style: {
            minWidth: "400px",
          },
          action: (
            <ToastAction
              altText="Go to pricing page to buy credits/subscription"
              asChild
            >
              <Link to={routes.PricingPageRoute.to}>
                Go to pricing page <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </ToastAction>
          ),
        });
      } else {
        toast({
          title: "Error",
          description:
            err instanceof Error ? err.message : "Something went wrong",
          variant: "destructive",
        });
      }
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="py-10 lg:mt-10">
      <div className="mx-auto max-w-7xl space-y-8 px-6 lg:px-8">
        <div className="mx-auto max-w-4xl text-center">
          <h2 className="text-foreground mt-2 text-4xl font-bold tracking-tight sm:text-5xl">
            <span className="text-primary">AI</span> HTML Animation
          </h2>
          <p className="text-muted-foreground mx-auto mt-6 max-w-2xl text-lg leading-8">
            Describe an animation and let AI write a self-contained HTML
            document for it. Every generation is rendered here in a sandboxed
            frame and saved to your history.
          </p>
        </div>

        <Card className="bg-muted/10">
          <CardContent className="space-y-4 px-6 py-8">
            <Label htmlFor="animation-prompt">Describe your animation</Label>
            <Textarea
              id="animation-prompt"
              value={prompt}
              maxLength={PROMPT_MAX_LENGTH}
              rows={4}
              placeholder="A neon grid horizon with a sun setting behind it, synthwave style"
              onChange={(e) => setPrompt(e.currentTarget.value)}
            />
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground text-sm">
                {prompt.length} / {PROMPT_MAX_LENGTH}
              </span>
              <Button
                onClick={handleGenerate}
                disabled={isGenerating || prompt.trim().length === 0}
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Generating…
                  </>
                ) : (
                  "Generate animation"
                )}
              </Button>
            </div>
          </CardContent>
        </Card>

        {html !== null && (
          <Card>
            <CardHeader>
              <CardTitle>Preview</CardTitle>
            </CardHeader>
            <CardContent>
              <AnimationPreview
                html={html}
                title="Generated animation preview"
              />
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Your animations</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {areAnimationsLoading && (
              <p className="text-muted-foreground text-sm">Loading history…</p>
            )}
            {animationsError && (
              <p className="text-destructive text-sm">
                Could not load your animations.
              </p>
            )}
            {animations?.length === 0 && (
              <p className="text-muted-foreground text-sm">
                You have not generated any animations yet.
              </p>
            )}
            {animations?.map((animation) => (
              <div
                key={animation.id}
                className="space-y-3 border-b pb-3 last:border-b-0"
              >
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {animation.prompt}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {new Date(animation.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setHtml(animation.html)}
                  >
                    <Play className="mr-1 h-4 w-4" />
                    Replay
                  </Button>
                </div>
                <AnimationExportControls
                  animationId={animation.id}
                  tasks={
                    exportTasks?.filter(
                      (task) => task.animationId === animation.id,
                    ) ?? []
                  }
                  onSubmitted={refetchExportTasks}
                />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/**
 * Renders generated HTML in an isolated frame.
 *
 * `sandbox="allow-scripts"` without `allow-same-origin` gives the frame an
 * opaque origin, so the document cannot reach the host's cookies, storage or
 * DOM, nor act as the host. The CSP injected by `buildPreviewDocument` then
 * stops it from loading anything off the network.
 */
function AnimationPreview({ html, title }: { html: string; title: string }) {
  return (
    <iframe
      title={title}
      sandbox="allow-scripts"
      srcDoc={buildPreviewDocument(html)}
      className="bg-background h-[480px] w-full rounded-md border"
    />
  );
}

/** The offered formats are exactly C-56's canonical set, never a copy of it. */
const EXPORT_FORMAT_OPTIONS: readonly ExportFormat[] =
  Object.values(EXPORT_FORMATS);

const NOT_EXPORTED_LABEL = "Not exported";

/**
 * User-facing wording for the four persisted statuses (C-04). The mapped type
 * makes a missing status a compile error; the lookup goes through a Map so a
 * status string coming off the wire needs no cast to be read safely.
 */
const EXPORT_STATUS_LABEL: { readonly [K in ExportStatus]: string } = {
  [EXPORT_STATUS.queued]: "Queued",
  [EXPORT_STATUS.processing]: "Rendering…",
  [EXPORT_STATUS.succeeded]: "Ready",
  [EXPORT_STATUS.failed]: "Failed",
};

const EXPORT_STATUS_LABELS: ReadonlyMap<string, string> = new Map(
  Object.entries(EXPORT_STATUS_LABEL),
);

/**
 * The export controls for one animation (C-46, C-63).
 *
 * Each format keeps its own task row, so the submit row follows the *selected*
 * format's task, and every existing task is listed underneath as the export
 * history. Everything shown is derived from the polled task rows plus the two
 * pure predicates: `canRequestExport` decides whether a (re-)submit is offered
 * and `isArtifactDownloadable` whether a download is. Neither is
 * re-implemented here — an expired-but-successful task is exactly "succeeded
 * and not downloadable", which is what produces the "start it again" wording
 * below.
 */
function AnimationExportControls({
  animationId,
  tasks,
  onSubmitted,
}: {
  animationId: string;
  tasks: ExportTaskSummary[];
  onSubmitted: () => void;
}) {
  const [format, setFormat] = useState<ExportFormat>(EXPORT_FORMAT_OPTIONS[0]);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Re-evaluated on every render, and the poll re-renders this component, so
  // an artifact that expires between two polls stops being offered.
  const now = new Date();
  // A lookup keyed by format, not a comparison chain (C-58).
  const tasksByFormat = new Map(tasks.map((task) => [task.format, task]));
  const selectedTask = tasksByFormat.get(format) ?? null;
  const canSubmit = canRequestExport({ task: selectedTask, now });
  const selectId = `export-format-${animationId}`;

  const handleExport = async () => {
    try {
      setIsSubmitting(true);
      await requestVideoExport({ animationId, format });
      onSubmitted();
    } catch (err) {
      toast({
        title: "Error",
        description:
          err instanceof Error ? err.message : "Something went wrong",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Label htmlFor={selectId} className="text-muted-foreground text-xs">
          Video format
        </Label>
        <div className="relative">
          <select
            id={selectId}
            value={format}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (isExportFormat(value)) {
                setFormat(value);
              }
            }}
            className="border-input bg-background focus-visible:ring-ring h-8 appearance-none rounded-md border py-1 pl-2 pr-7 text-xs shadow-sm focus-visible:outline-none focus-visible:ring-1"
          >
            {EXPORT_FORMAT_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option.toUpperCase()}
              </option>
            ))}
          </select>
          <ChevronDown className="text-muted-foreground pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2" />
        </div>

        {selectedTask === null && (
          <span className="text-muted-foreground text-xs">
            {NOT_EXPORTED_LABEL}
          </span>
        )}

        {canSubmit && (
          <Button size="sm" disabled={isSubmitting} onClick={handleExport}>
            {isSubmitting ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <Video className="mr-1 h-4 w-4" />
            )}
            {selectedTask === null ? "Export video" : "Export again"}
          </Button>
        )}
      </div>

      {tasks.length > 0 && (
        <ul className="space-y-1">
          {tasks.map((task) => (
            <ExportHistoryRow key={task.id} task={task} now={now} />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * One line of the export history: this format's status, and whatever follow-up
 * the status allows (download, expiry note, failure reason).
 */
function ExportHistoryRow({
  task,
  now,
}: {
  task: ExportTaskSummary;
  now: Date;
}) {
  const [isDownloading, setIsDownloading] = useState<boolean>(false);

  const downloadable = isArtifactDownloadable({ task, now });
  const taskFormat = isExportFormat(task.format) ? task.format : null;
  const hasExpired = task.status === EXPORT_STATUS.succeeded && !downloadable;
  const hasFailed = task.status === EXPORT_STATUS.failed;

  const handleDownload = async () => {
    if (taskFormat === null) {
      return;
    }
    try {
      setIsDownloading(true);
      await downloadVideoExport({ taskId: task.id, format: taskFormat });
    } catch (err) {
      toast({
        title: "Error",
        description:
          err instanceof Error ? err.message : "Something went wrong",
        variant: "destructive",
      });
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-3">
      <span className="text-foreground w-12 text-xs font-medium">
        {task.format.toUpperCase()}
      </span>
      <span className="text-muted-foreground text-xs">
        {EXPORT_STATUS_LABELS.get(task.status) ?? NOT_EXPORTED_LABEL}
        {" · "}
        {new Date(task.updatedAt).toLocaleString()}
      </span>

      {downloadable && taskFormat !== null && (
        <Button
          variant="outline"
          size="sm"
          disabled={isDownloading}
          onClick={handleDownload}
        >
          <Download className="mr-1 h-4 w-4" />
          Download
        </Button>
      )}

      {hasExpired && (
        <span className="text-muted-foreground text-xs">
          This export has expired — you can start it again.
        </span>
      )}

      {hasFailed && (
        <span className="text-destructive text-xs">
          {task.failureReason ?? "The export failed."}
        </span>
      )}
    </li>
  );
}
