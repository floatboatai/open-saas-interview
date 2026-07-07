import { Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import {
  generateHtmlAnimation,
  getAnimationRenderDownload,
  getAnimationRenderJobs,
  getHtmlAnimations,
  queueAnimationRenderJob,
  useQuery,
} from "wasp/client/operations";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Label } from "../client/components/ui/label";
import { Textarea } from "../client/components/ui/textarea";
import { toast } from "../client/hooks/use-toast";
import { AnimationPreview } from "./AnimationPreview";
import { ANIMATION_RENDER_JOB_STATUS } from "./schemas";

export function HtmlAnimationPage() {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [prompt, setPrompt] = useState("");
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [latestAnimationId, setLatestAnimationId] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [renderingAnimationId, setRenderingAnimationId] = useState<string | null>(
    null,
  );
  const { data: history, refetch: refetchHistory } = useQuery(getHtmlAnimations);
  const { data: renderJobs, refetch: refetchRenderJobs } = useQuery(
    getAnimationRenderJobs,
  );

  const importedPrompt =
    searchParams.get("prompt") ??
    (location.state as { prompt?: string } | null)?.prompt ??
    null;

  useEffect(() => {
    if (importedPrompt) {
      setPrompt(importedPrompt);
    }
  }, [importedPrompt]);

  const renderJobsByAnimationId = useMemo(() => {
    const map = new Map<string, NonNullable<typeof renderJobs>[number]>();
    renderJobs?.forEach((job) => {
      map.set(job.htmlAnimationId, job);
    });
    return map;
  }, [renderJobs]);

  async function handleGenerate() {
    if (!prompt.trim()) {
      return;
    }

    setIsGenerating(true);
    try {
      const result = await generateHtmlAnimation({
        prompt,
        idempotencyKey: crypto.randomUUID(),
      });
      setPreviewHtml(result.htmlContent);
      setLatestAnimationId(result.id);
      await refetchHistory();
    } catch (error) {
      toast({
        title: "HTML animation generation failed",
        description:
          error instanceof Error ? error.message : "Unknown error occurred.",
        variant: "destructive",
      });
    } finally {
      setIsGenerating(false);
    }
  }

  async function handleRenderVideo(htmlAnimationId: string) {
    setRenderingAnimationId(htmlAnimationId);
    try {
      await queueAnimationRenderJob({ htmlAnimationId });
      await refetchRenderJobs();
      toast({
        title: "Video render started",
        description:
          "The animation is being converted to WebM. Refresh status in a few seconds.",
      });
    } catch (error) {
      toast({
        title: "Video render failed",
        description:
          error instanceof Error ? error.message : "Unknown error occurred.",
        variant: "destructive",
      });
    } finally {
      setRenderingAnimationId(null);
    }
  }

  async function handleDownload(jobId: string) {
    try {
      const download = await getAnimationRenderDownload({ jobId });
      const link = document.createElement("a");
      link.href = download.dataUrl;
      link.download = download.fileName;
      link.click();
    } catch (error) {
      toast({
        title: "Download failed",
        description:
          error instanceof Error ? error.message : "Unknown error occurred.",
        variant: "destructive",
      });
    }
  }

  return (
    <div className="py-10 lg:mt-10">
      <div className="mx-auto max-w-6xl px-6 lg:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <h2 className="text-foreground mt-2 text-4xl font-bold tracking-tight sm:text-5xl">
            AI HTML Animation
          </h2>
          <p className="text-muted-foreground mx-auto mt-6 max-w-2xl text-lg leading-8">
            Generate a self-contained HTML animation, preview it in a sandboxed
            iframe with CSP, and optionally export it to WebM.
          </p>
        </div>

        {importedPrompt && (
          <Card className="border-primary/30 bg-primary/5 my-6">
            <CardContent className="flex items-center gap-3 px-6 py-4 text-sm">
              <Sparkles className="text-primary size-4" />
              Optimized prompt imported from Prompt Optimizer.
            </CardContent>
          </Card>
        )}

        <Card className="bg-muted/10 my-8">
          <CardContent className="space-y-6 px-6 py-8">
            <div className="space-y-2">
              <Label htmlFor="animation-prompt">Animation prompt</Label>
              <Textarea
                id="animation-prompt"
                rows={5}
                value={prompt}
                onChange={(event) => setPrompt(event.currentTarget.value)}
                placeholder="A bouncing gradient orb that pulses every 2 seconds..."
              />
            </div>
            <Button
              onClick={handleGenerate}
              disabled={isGenerating || !prompt.trim()}
            >
              {isGenerating ? "Generating..." : "Generate animation"}
            </Button>
          </CardContent>
        </Card>

        {previewHtml && latestAnimationId && (
          <Card className="mb-8">
            <CardHeader className="flex flex-row items-center justify-between gap-4">
              <CardTitle>Preview</CardTitle>
              <RenderActions
                renderJob={renderJobsByAnimationId.get(latestAnimationId)}
                isRendering={renderingAnimationId === latestAnimationId}
                onRender={() => handleRenderVideo(latestAnimationId)}
                onDownload={handleDownload}
              />
            </CardHeader>
            <CardContent>
              <AnimationPreview htmlContent={previewHtml} />
            </CardContent>
          </Card>
        )}

        {history && history.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Recent animations</CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              {history.map((item) => (
                <div key={item.id} className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-muted-foreground text-xs">
                        {new Date(item.createdAt).toLocaleString()}
                      </p>
                      <p className="text-sm">{item.prompt}</p>
                    </div>
                    <RenderActions
                      renderJob={renderJobsByAnimationId.get(item.id)}
                      isRendering={renderingAnimationId === item.id}
                      onRender={() => handleRenderVideo(item.id)}
                      onDownload={handleDownload}
                    />
                  </div>
                  <AnimationPreview htmlContent={item.htmlContent} />
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

function RenderActions({
  renderJob,
  isRendering,
  onRender,
  onDownload,
}: {
  renderJob?: {
    id: string;
    htmlAnimationId: string;
    status: string;
    errorMessage: string | null;
  };
  isRendering: boolean;
  onRender: () => void;
  onDownload: (jobId: string) => void;
}) {
  if (renderJob?.status === ANIMATION_RENDER_JOB_STATUS.Succeeded) {
    return (
      <Button variant="outline" onClick={() => onDownload(renderJob.id)}>
        Download WebM
      </Button>
    );
  }

  if (
    renderJob?.status === ANIMATION_RENDER_JOB_STATUS.Queued ||
    renderJob?.status === ANIMATION_RENDER_JOB_STATUS.Processing ||
    isRendering
  ) {
    return <Button disabled>Rendering video...</Button>;
  }

  if (renderJob?.status === ANIMATION_RENDER_JOB_STATUS.Failed) {
    return (
      <div className="flex flex-col items-end gap-2">
        <Button variant="outline" onClick={onRender}>
          Retry video render
        </Button>
        <p className="text-destructive max-w-xs text-right text-xs">
          {renderJob.errorMessage}
        </p>
      </div>
    );
  }

  return (
    <Button variant="outline" onClick={onRender} disabled={isRendering}>
      Export WebM
    </Button>
  );
}
