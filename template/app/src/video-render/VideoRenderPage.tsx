import { type FormEvent, useMemo, useState } from "react";
import {
  createVideoRender,
  getVideoDownloadUrl,
  getVideoRenders,
  retryVideoRender,
  useQuery,
} from "wasp/client/operations";
import { Download, RefreshCw, Video } from "lucide-react";
import { Alert, AlertDescription } from "../client/components/ui/alert";
import { Button } from "../client/components/ui/button";
import { Card, CardContent, CardTitle } from "../client/components/ui/card";
import { Input } from "../client/components/ui/input";
import { Label } from "../client/components/ui/label";
import { Progress } from "../client/components/ui/progress";
import { toast } from "../client/hooks/use-toast";
import type { VideoRenderListItem, VideoRenderStatus } from "./types";

const SAMPLE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <style>
    * { box-sizing: border-box; }
    html, body { width: 100%; height: 100%; margin: 0; overflow: hidden; }
    body {
      display: grid;
      place-items: center;
      background: radial-gradient(circle at 50% 40%, #172554, #020617 68%);
    }
    .orb {
      width: 120px;
      height: 120px;
      border-radius: 999px;
      background: linear-gradient(135deg, #38bdf8, #8b5cf6);
      box-shadow: 0 0 60px rgba(56, 189, 248, .55);
      animation: bounce 1.1s ease-in-out infinite alternate;
    }
    @keyframes bounce {
      from { transform: translateY(140px) scaleX(1.08) scaleY(.92); }
      to   { transform: translateY(-140px) scaleX(.96) scaleY(1.04); }
    }
  </style>
</head>
<body>
  <div class="orb"></div>
</body>
</html>`;

export function VideoRenderPage() {
  const renders = useQuery(getVideoRenders, undefined, {
    refetchInterval: 2_000,
  });
  const [html, setHtml] = useState(SAMPLE_HTML);
  const [format, setFormat] = useState<"MP4" | "WEBM">("MP4");
  const [durationSeconds, setDurationSeconds] = useState(5);
  const [width, setWidth] = useState(1280);
  const [height, setHeight] = useState(720);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [busyRenderId, setBusyRenderId] = useState<string | null>(null);

  const hasActiveRender = useMemo(
    () => renders.data?.some((render) => isActiveStatus(render.status)) ?? false,
    [renders.data],
  );

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSubmitting(true);

    try {
      await createVideoRender({
        html,
        format,
        durationSeconds,
        width,
        height,
      });
      await renders.refetch();
      toast({
        title: "Render queued",
        description: "The background worker has accepted your animation.",
      });
    } catch (error) {
      toast({
        title: "Unable to queue render",
        description: getErrorMessage(error),
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRetry = async (id: string) => {
    setBusyRenderId(id);
    try {
      await retryVideoRender({ id });
      await renders.refetch();
      toast({
        title: "Retry queued",
        description: "The failed render will receive a fresh retry budget.",
      });
    } catch (error) {
      toast({
        title: "Unable to retry render",
        description: getErrorMessage(error),
        variant: "destructive",
      });
    } finally {
      setBusyRenderId(null);
    }
  };

  const handleDownload = async (id: string) => {
    setBusyRenderId(id);
    try {
      const url = await getVideoDownloadUrl({ id });
      setBusyRenderId(null);
      window.location.assign(url);
    } catch (error) {
      toast({
        title: "Unable to create download link",
        description: getErrorMessage(error),
        variant: "destructive",
      });
      setBusyRenderId(null);
    }
  };

  return (
    <div className="py-10 lg:mt-10">
      <div className="mx-auto max-w-7xl px-6 lg:px-8">
        <div className="mx-auto max-w-4xl text-center">
          <h1 className="text-foreground mt-2 text-4xl font-bold tracking-tight sm:text-5xl">
            HTML Animation <span className="text-primary">Video Renderer</span>
          </h1>
          <p className="text-muted-foreground mx-auto mt-6 max-w-3xl text-lg leading-8">
            Queue an untrusted, self-contained HTML animation for background
            rendering. Export WebM directly or transcode the capture to MP4.
          </p>
        </div>

        <div className="mt-10 grid gap-8 xl:grid-cols-[1.25fr_1fr]">
          <Card>
            <CardContent className="space-y-6 p-6 sm:p-8">
              <CardTitle>New render</CardTitle>
              <form onSubmit={handleSubmit} className="space-y-5">
                <div className="space-y-2">
                  <Label htmlFor="animation-html">Self-contained HTML</Label>
                  <textarea
                    id="animation-html"
                    value={html}
                    onChange={(event) => setHtml(event.target.value)}
                    rows={18}
                    spellCheck={false}
                    className="border-input bg-background ring-offset-background placeholder:text-muted-foreground focus-visible:ring-ring min-h-80 w-full rounded-md border px-3 py-2 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
                  />
                  <p className="text-muted-foreground text-xs">
                    External network access is disabled inside the render browser.
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="format">Output format</Label>
                    <select
                      id="format"
                      value={format}
                      onChange={(event) =>
                        setFormat(event.target.value as "MP4" | "WEBM")
                      }
                      className="border-input bg-background h-10 w-full rounded-md border px-3 text-sm"
                    >
                      <option value="MP4">MP4 (H.264)</option>
                      <option value="WEBM">WebM</option>
                    </select>
                  </div>
                  <NumberField
                    id="duration"
                    label="Duration (seconds)"
                    value={durationSeconds}
                    min={1}
                    max={15}
                    step={1}
                    onChange={setDurationSeconds}
                  />
                  <NumberField
                    id="width"
                    label="Width"
                    value={width}
                    min={320}
                    max={1920}
                    step={2}
                    onChange={setWidth}
                  />
                  <NumberField
                    id="height"
                    label="Height"
                    value={height}
                    min={240}
                    max={1080}
                    step={2}
                    onChange={setHeight}
                  />
                </div>

                <Button type="submit" disabled={isSubmitting} className="w-full">
                  <Video className="mr-2 h-4 w-4" />
                  {isSubmitting ? "Queueing..." : "Render in background"}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="h-fit">
            <CardContent className="space-y-5 p-6 sm:p-8">
              <div className="flex items-center justify-between gap-4">
                <CardTitle>Render history</CardTitle>
                {hasActiveRender && (
                  <span className="text-muted-foreground text-xs">
                    Polling every 2s
                  </span>
                )}
              </div>

              {renders.isLoading && (
                <p className="text-muted-foreground">Loading renders...</p>
              )}
              {renders.error && (
                <Alert variant="destructive">
                  <AlertDescription>{renders.error.message}</AlertDescription>
                </Alert>
              )}

              {renders.data?.length ? (
                <div className="space-y-4">
                  {renders.data.map((render) => (
                    <RenderRow
                      key={render.id}
                      render={render as VideoRenderListItem}
                      busy={busyRenderId === render.id}
                      onRetry={handleRetry}
                      onDownload={handleDownload}
                    />
                  ))}
                </div>
              ) : (
                !renders.isLoading && (
                  <p className="text-muted-foreground text-sm">
                    No render jobs yet. The first job will appear here immediately
                    after it is queued.
                  </p>
                )
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function NumberField({
  id,
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(Number(event.target.value))}
        required
      />
    </div>
  );
}

function RenderRow({
  render,
  busy,
  onRetry,
  onDownload,
}: {
  render: VideoRenderListItem;
  busy: boolean;
  onRetry: (id: string) => Promise<void>;
  onDownload: (id: string) => Promise<void>;
}) {
  return (
    <div className="border-border space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-foreground font-semibold">
              {render.format} · {render.width}×{render.height}
            </span>
            <StatusPill status={render.status} />
          </div>
          <p className="text-muted-foreground mt-1 text-xs">
            {render.durationSeconds}s · attempt {render.attempt}/
            {render.maxAttempts} · {formatDate(render.createdAt)}
          </p>
        </div>
        {render.status === "FAILED" && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void onRetry(render.id)}
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            Retry
          </Button>
        )}
        {render.status === "SUCCEEDED" && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void onDownload(render.id)}
          >
            <Download className="mr-2 h-4 w-4" />
            Download
          </Button>
        )}
      </div>

      <Progress value={render.progress} className="w-full" />

      <div className="text-muted-foreground flex justify-between gap-3 text-xs">
        <span>{render.progress}%</span>
        {render.outputSizeBytes ? (
          <span>{formatBytes(render.outputSizeBytes)}</span>
        ) : null}
      </div>

      {render.error && (
        <Alert variant="destructive">
          <AlertDescription>{render.error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

function StatusPill({ status }: { status: VideoRenderStatus }) {
  return (
    <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[11px] font-medium">
      {status}
    </span>
  );
}

function isActiveStatus(status: VideoRenderStatus) {
  return !["SUCCEEDED", "FAILED"].includes(status);
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(date: Date) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(date));
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unexpected error.";
}
