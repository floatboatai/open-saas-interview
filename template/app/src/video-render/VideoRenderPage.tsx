import {
  cancelVideoRenderJob,
  createVideoRenderJob,
  deleteVideoRenderJob,
  getVideoRenderJobs,
  retryVideoRenderJob,
  useQuery,
} from "wasp/client/operations";
import { type VideoRenderJob } from "wasp/entities";

import {
  Code2,
  Eye,
  Film,
  Layers,
  Loader2,
  PlaySquare,
  Settings2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Input } from "../client/components/ui/input";
import { Label } from "../client/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../client/components/ui/select";
import { Textarea } from "../client/components/ui/textarea";
import { toast } from "../client/hooks/use-toast";
import { JobCard } from "./components/JobCard";
import { PresetSelector } from "./components/PresetSelector";
import { ANIMATION_PRESETS } from "./presets";
import { type AnimationPreset, RenderJobStatus } from "./types";

export function VideoRenderPage() {
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(
    ANIMATION_PRESETS[0].id,
  );
  const [title, setTitle] = useState("Quantum Particle Vortex");
  const [htmlContent, setHtmlContent] = useState(
    ANIMATION_PRESETS[0].htmlContent,
  );
  const [durationSeconds, setDurationSeconds] = useState<number>(5);
  const [fps, setFps] = useState<24 | 30 | 60>(30);
  const [resolution, setResolution] = useState<string>("1280x720");
  const [format, setFormat] = useState<"MP4" | "WEBM">("MP4");
  const [activeTab, setActiveTab] = useState<"editor" | "preview">("preview");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Queries
  const {
    data: jobs,
    refetch,
    isLoading: isJobsLoading,
  } = useQuery(getVideoRenderJobs);

  // Adaptive short-polling: poll every 1.5s only while any job is PENDING or PROCESSING
  const hasActiveJobs = useMemo(() => {
    return jobs?.some(
      (j: VideoRenderJob) =>
        j.status === RenderJobStatus.PENDING ||
        j.status === RenderJobStatus.PROCESSING,
    );
  }, [jobs]);

  useEffect(() => {
    if (!hasActiveJobs) return;
    const interval = setInterval(() => {
      refetch();
    }, 1500);
    return () => clearInterval(interval);
  }, [hasActiveJobs, refetch]);

  const [width, height] = useMemo(() => {
    const parts = resolution.split("x").map(Number);
    return [parts[0] || 1280, parts[1] || 720];
  }, [resolution]);

  const handleSelectPreset = (preset: AnimationPreset) => {
    setSelectedPresetId(preset.id);
    setTitle(preset.title);
    setHtmlContent(preset.htmlContent);
    setDurationSeconds(preset.defaultDuration);
    setFps(preset.defaultFps);
    setResolution(`${preset.defaultWidth}x${preset.defaultHeight}`);
  };

  const handleCreateRenderJob = async () => {
    if (!htmlContent.trim()) {
      toast({
        title: "Validation Error",
        description: "Please provide HTML animation code to render.",
        variant: "destructive",
      });
      return;
    }

    try {
      setIsSubmitting(true);
      await createVideoRenderJob({
        title,
        htmlContent,
        durationSeconds,
        fps,
        width,
        height,
        format,
      });

      toast({
        title: "Render Job Queued",
        description:
          "Your animation is now rendering in the background pipeline.",
      });

      await refetch();
    } catch (error) {
      toast({
        title: "Creation Failed",
        description:
          error instanceof Error
            ? error.message
            : "Failed to create render job",
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRetryJob = async (id: string) => {
    try {
      await retryVideoRenderJob({ id });
      toast({
        title: "Job Re-queued",
        description: "Task has been submitted for retry.",
      });
      await refetch();
    } catch (error) {
      toast({
        title: "Retry Failed",
        description:
          error instanceof Error ? error.message : "Failed to retry job",
        variant: "destructive",
      });
    }
  };

  const handleCancelJob = async (id: string) => {
    try {
      await cancelVideoRenderJob({ id });
      toast({
        title: "Job Cancelled",
        description: "Queued task has been cancelled.",
      });
      await refetch();
    } catch (error) {
      toast({
        title: "Cancel Failed",
        description:
          error instanceof Error ? error.message : "Failed to cancel job",
        variant: "destructive",
      });
    }
  };

  const handleDeleteJob = async (id: string) => {
    try {
      await deleteVideoRenderJob({ id });
      toast({
        title: "Job Deleted",
        description: "Task record and video asset removed.",
      });
      await refetch();
    } catch (error) {
      toast({
        title: "Delete Failed",
        description:
          error instanceof Error ? error.message : "Failed to delete job",
        variant: "destructive",
      });
    }
  };

  return (
    <div className="py-8 lg:py-12">
      <div className="mx-auto max-w-7xl space-y-10 px-4 sm:px-6 lg:px-8">
        {/* Header Title */}
        <div className="mx-auto max-w-3xl space-y-3 text-center">
          <div className="bg-primary/10 text-primary inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold">
            <Film className="h-3.5 w-3.5" />
            High Performance Headless Media Pipeline
          </div>
          <h1 className="text-foreground text-3xl font-bold tracking-tight sm:text-4xl">
            HTML Animation to <span className="text-primary">MP4 / WebM</span>{" "}
            Studio
          </h1>
          <p className="text-muted-foreground text-base">
            Render dynamic CSS, SVG, and Canvas web animations into
            high-definition, zero-dropframe videos with background task
            orchestration, automatic retries, and sandbox security.
          </p>
        </div>

        {/* Studio Grid */}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Left Column: Editor & Configuration */}
          <div className="space-y-6 lg:col-span-7">
            <Card className="border-border/60">
              <CardHeader className="p-5 pb-3">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <PlaySquare className="text-primary h-5 w-5" />
                  Animation Studio
                </CardTitle>
                <CardDescription>
                  Choose a template or write custom HTML5/Canvas/CSS animation
                  code.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5 p-5 pt-0">
                {/* Presets */}
                <PresetSelector
                  selectedPresetId={selectedPresetId}
                  onSelectPreset={handleSelectPreset}
                />

                {/* Animation Title */}
                <div className="space-y-2">
                  <Label htmlFor="title" className="text-xs font-semibold">
                    Video Title
                  </Label>
                  <Input
                    id="title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Enter video project title"
                  />
                </div>

                {/* Code / Preview Tab Selector */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold">
                      Animation Source
                    </Label>
                    <div className="bg-muted flex rounded-lg border p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setActiveTab("preview")}
                        className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                          activeTab === "preview"
                            ? "bg-background text-foreground font-medium shadow-sm"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Live Preview
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab("editor")}
                        className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                          activeTab === "editor"
                            ? "bg-background text-foreground font-medium shadow-sm"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <Code2 className="h-3.5 w-3.5" />
                        HTML Code
                      </button>
                    </div>
                  </div>

                  {activeTab === "editor" ? (
                    <Textarea
                      rows={12}
                      value={htmlContent}
                      onChange={(e) => {
                        setHtmlContent(e.target.value);
                        setSelectedPresetId(null);
                      }}
                      className="font-mono text-xs leading-relaxed"
                      placeholder="Enter standalone HTML with CSS/Canvas/JS..."
                    />
                  ) : (
                    <div className="flex aspect-video items-center justify-center overflow-hidden rounded-md border bg-black">
                      <iframe
                        title="Animation Sandbox Preview"
                        srcDoc={htmlContent}
                        sandbox="allow-scripts"
                        className="h-full w-full border-0"
                      />
                    </div>
                  )}
                </div>

                {/* Parameter Controls */}
                <div className="bg-muted/20 space-y-4 rounded-lg border p-4">
                  <div className="text-muted-foreground flex items-center gap-2 text-xs font-semibold">
                    <Settings2 className="h-3.5 w-3.5" />
                    Transcoding & Resolution Parameters
                  </div>

                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                    {/* Resolution */}
                    <div className="space-y-1.5">
                      <Label className="text-muted-foreground text-[11px]">
                        Resolution
                      </Label>
                      <Select value={resolution} onValueChange={setResolution}>
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="Resolution" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="1920x1080">
                            1080P (16:9)
                          </SelectItem>
                          <SelectItem value="1280x720">720P (16:9)</SelectItem>
                          <SelectItem value="720x720">Square (1:1)</SelectItem>
                          <SelectItem value="720x1280">
                            Vertical (9:16)
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Duration */}
                    <div className="space-y-1.5">
                      <Label className="text-muted-foreground text-[11px]">
                        Duration
                      </Label>
                      <Select
                        value={String(durationSeconds)}
                        onValueChange={(val) => setDurationSeconds(Number(val))}
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="Duration" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="3">3 Seconds</SelectItem>
                          <SelectItem value="5">5 Seconds</SelectItem>
                          <SelectItem value="10">10 Seconds</SelectItem>
                          <SelectItem value="15">15 Seconds</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {/* FPS */}
                    <div className="space-y-1.5">
                      <Label className="text-muted-foreground text-[11px]">
                        Frame Rate
                      </Label>
                      <Select
                        value={String(fps)}
                        onValueChange={(val) =>
                          setFps(Number(val) as 24 | 30 | 60)
                        }
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="FPS" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="24">24 FPS (Cinematic)</SelectItem>
                          <SelectItem value="30">30 FPS (Standard)</SelectItem>
                          <SelectItem value="60">
                            60 FPS (Ultra Smooth)
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Format */}
                    <div className="space-y-1.5">
                      <Label className="text-muted-foreground text-[11px]">
                        Container
                      </Label>
                      <Select
                        value={format}
                        onValueChange={(val) =>
                          setFormat(val as "MP4" | "WEBM")
                        }
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="Format" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="MP4">MP4 (H.264)</SelectItem>
                          <SelectItem value="WEBM">WebM (VP9)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>

                {/* Submit Action */}
                <Button
                  type="button"
                  size="lg"
                  disabled={isSubmitting}
                  onClick={handleCreateRenderJob}
                  className="w-full gap-2 font-semibold shadow-md"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Queueing Background Transcode...
                    </>
                  ) : (
                    <>
                      <Film className="h-4 w-4" />
                      Start Background Video Rendering
                    </>
                  )}
                </Button>
              </CardContent>
            </Card>
          </div>

          {/* Right Column: Task Queue & History */}
          <div className="space-y-6 lg:col-span-5">
            <Card className="border-border/60">
              <CardHeader className="p-5 pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Layers className="text-primary h-5 w-5" />
                    Render Queue & Exports
                  </CardTitle>
                  {hasActiveJobs && (
                    <span className="flex items-center gap-1.5 text-xs font-medium text-blue-500">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Auto-syncing
                    </span>
                  )}
                </div>
                <CardDescription>
                  Track progress, play exports, or retry failed render jobs.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-5 pt-0">
                {isJobsLoading ? (
                  <div className="text-muted-foreground flex h-48 items-center justify-center text-sm">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Loading task queue...
                  </div>
                ) : jobs && jobs.length > 0 ? (
                  <div className="max-h-[720px] space-y-4 overflow-y-auto pr-1">
                    {jobs.map((job: VideoRenderJob) => (
                      <JobCard
                        key={job.id}
                        job={job}
                        onRetry={handleRetryJob}
                        onCancel={handleCancelJob}
                        onDelete={handleDeleteJob}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="text-muted-foreground flex flex-col items-center justify-center rounded-lg border border-dashed p-10 text-center">
                    <Film className="text-muted-foreground/60 mb-2 h-8 w-8 stroke-1" />
                    <p className="text-sm font-medium">No Render Jobs Yet</p>
                    <p className="text-muted-foreground/80 mt-1 text-xs">
                      Configure your animation and click render to start.
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
