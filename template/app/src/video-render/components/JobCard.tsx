import {
  AlertCircle,
  Clock,
  Download,
  Film,
  Loader2,
  Play,
  RotateCcw,
  Trash2,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { type VideoRenderJob } from "wasp/entities";
import { Button } from "../../client/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "../../client/components/ui/card";
import { Progress } from "../../client/components/ui/progress";
import { RenderJobStatus } from "../types";

interface JobCardProps {
  job: VideoRenderJob;
  onRetry: (id: string) => Promise<void>;
  onCancel: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export function JobCard({ job, onRetry, onCancel, onDelete }: JobCardProps) {
  const [isPlayingVideo, setIsPlayingVideo] = useState(false);
  const [isActionLoading, setIsActionLoading] = useState(false);

  const formatFileSize = (bytes?: number | null) => {
    if (!bytes) return "N/A";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const handleAction = async (action: () => Promise<void>) => {
    try {
      setIsActionLoading(true);
      await action();
    } catch (e) {
      console.error("[JobCard] Action error:", e);
    } finally {
      setIsActionLoading(false);
    }
  };

  const renderStatusBadge = () => {
    switch (job.status) {
      case RenderJobStatus.PENDING:
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/20 bg-amber-500/10 px-2.5 py-0.5 text-xs font-semibold text-amber-500">
            <Clock className="h-3 w-3" />
            Queued
          </span>
        );
      case RenderJobStatus.PROCESSING:
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-500/20 bg-blue-500/10 px-2.5 py-0.5 text-xs font-semibold text-blue-500">
            <Loader2 className="h-3 w-3 animate-spin" />
            Rendering ({job.progress ?? 0}%)
          </span>
        );
      case RenderJobStatus.COMPLETED:
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-500">
            <Film className="h-3 w-3" />
            Ready
          </span>
        );
      case RenderJobStatus.FAILED:
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/20 bg-rose-500/10 px-2.5 py-0.5 text-xs font-semibold text-rose-500">
            <AlertCircle className="h-3 w-3" />
            Failed
          </span>
        );
      case RenderJobStatus.CANCELLED:
        return (
          <span className="bg-muted text-muted-foreground inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold">
            <XCircle className="h-3 w-3" />
            Cancelled
          </span>
        );
      default:
        return null;
    }
  };

  const formattedTime = () => {
    try {
      const date = job.createdAt ? new Date(job.createdAt) : new Date();
      return isNaN(date.getTime())
        ? "Just now"
        : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch {
      return "Just now";
    }
  };

  return (
    <Card className="border-border/60 overflow-hidden transition-all hover:shadow-md">
      <CardHeader className="p-4 pb-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="truncate text-base font-semibold">
            {job.title || "Untitled Video"}
          </CardTitle>
          {renderStatusBadge()}
        </div>
        <div className="text-muted-foreground flex flex-wrap items-center gap-3 pt-1 text-xs">
          <span>{job.format || "MP4"}</span>
          <span>•</span>
          <span>
            {job.width || 1280}x{job.height || 720}
          </span>
          <span>•</span>
          <span>
            {job.durationSeconds || 5}s @ {job.fps || 30}fps
          </span>
          {job.videoSize ? (
            <>
              <span>•</span>
              <span>{formatFileSize(job.videoSize)}</span>
            </>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-3 p-4 pt-2">
        {/* Processing Progress Bar */}
        {job.status === RenderJobStatus.PROCESSING && (
          <div className="space-y-1.5 py-1">
            <div className="text-muted-foreground flex justify-between text-xs">
              <span>{job.currentStep ?? "Processing..."}</span>
              <span className="font-mono">{job.progress ?? 0}%</span>
            </div>
            <Progress value={job.progress ?? 0} className="h-2" />
          </div>
        )}

        {/* Failed Error Message & Retry Counter */}
        {job.status === RenderJobStatus.FAILED && (
          <div className="bg-destructive/10 text-destructive rounded-md p-2.5 text-xs">
            <p className="font-medium">Render Error:</p>
            <p className="text-destructive/90 mt-0.5 line-clamp-2">
              {job.errorMessage || "Unknown rendering failure"}
            </p>
            {(job.retryCount ?? 0) > 0 && (
              <p className="mt-1 text-[11px] opacity-75">
                Retries exhausted ({job.retryCount}/{job.maxRetries ?? 3})
              </p>
            )}
          </div>
        )}

        {/* Video Player when Completed */}
        {job.status === RenderJobStatus.COMPLETED && job.videoUrl && (
          <div className="overflow-hidden rounded-md border bg-black">
            {isPlayingVideo ? (
              <video
                src={job.videoUrl}
                controls
                autoPlay
                loop
                playsInline
                className="aspect-video w-full object-contain"
              />
            ) : (
              <div
                onClick={() => setIsPlayingVideo(true)}
                className="group relative flex aspect-video w-full cursor-pointer items-center justify-center bg-zinc-950/80 transition-colors hover:bg-zinc-900/90"
              >
                <div className="bg-primary/90 text-primary-foreground flex h-12 w-12 items-center justify-center rounded-full shadow-lg transition-transform group-hover:scale-110">
                  <Play className="ml-0.5 h-5 w-5 fill-current" />
                </div>
                <span className="absolute bottom-2 right-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white">
                  Click to play
                </span>
              </div>
            )}
          </div>
        )}
      </CardContent>

      <CardFooter className="bg-muted/20 flex items-center justify-between border-t p-3">
        <span className="text-muted-foreground text-[11px]">
          {formattedTime()}
        </span>

        <div className="flex items-center gap-1.5">
          {job.status === RenderJobStatus.COMPLETED && job.videoUrl && (
            <Button
              asChild
              variant="default"
              size="sm"
              className="h-8 gap-1 text-xs"
            >
              <a
                href={job.videoUrl}
                download={`animation-${job.id}.${(job.format || "mp4").toLowerCase()}`}
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </a>
            </Button>
          )}

          {(job.status === RenderJobStatus.FAILED ||
            job.status === RenderJobStatus.CANCELLED) && (
            <Button
              variant="outline"
              size="sm"
              disabled={isActionLoading}
              onClick={() => handleAction(() => onRetry(job.id))}
              className="h-8 gap-1 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry
            </Button>
          )}

          {job.status === RenderJobStatus.PENDING && (
            <Button
              variant="ghost"
              size="sm"
              disabled={isActionLoading}
              onClick={() => handleAction(() => onCancel(job.id))}
              className="text-muted-foreground hover:text-foreground h-8 gap-1 text-xs"
            >
              <XCircle className="h-3.5 w-3.5" />
              Cancel
            </Button>
          )}

          <Button
            variant="ghost"
            size="sm"
            disabled={isActionLoading}
            onClick={() => handleAction(() => onDelete(job.id))}
            className="text-muted-foreground hover:text-destructive h-8 w-8 p-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </CardFooter>
    </Card>
  );
}
