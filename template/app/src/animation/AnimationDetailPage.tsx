import { ArrowLeft, Download, RefreshCw, Save, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { useParams } from "react-router";
import {
  getAnimation,
  getAnimationDownloadUrls,
  renameAnimation,
  retryAnimationGeneration,
  retryAnimationRender,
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
import { Input } from "../client/components/ui/input";
import { Progress } from "../client/components/ui/progress";
import { toast } from "../client/hooks/use-toast";
import { AnimationPreview } from "./AnimationPreview";
import { AnimationStatus } from "./AnimationStatus";

const NIL_ID = "00000000-0000-0000-0000-000000000000";

export function AnimationDetailPage() {
  const { id } = useParams();
  const animationQuery = useQuery(
    getAnimation,
    { id: id ?? NIL_ID },
    { enabled: Boolean(id) },
  );
  const animation = animationQuery.data;
  const animationTitle = animation?.title;
  const renderStatus = animation?.render?.status;
  const generationStatus = animation?.generationStatus;
  const refetchAnimation = animationQuery.refetch;
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (animationTitle) setTitle(animationTitle);
  }, [animationTitle]);

  useEffect(() => {
    const shouldPoll =
      generationStatus === "GENERATING" ||
      renderStatus === "QUEUED" ||
      renderStatus === "RENDERING";
    if (!shouldPoll) return;
    const interval = window.setInterval(() => refetchAnimation(), 2500);
    return () => window.clearInterval(interval);
  }, [generationStatus, refetchAnimation, renderStatus]);

  async function saveTitle() {
    if (!animation || !title.trim()) return;
    setBusy(true);
    try {
      await renameAnimation({ id: animation.id, title });
      await animationQuery.refetch();
      toast({ title: "Title saved" });
    } finally {
      setBusy(false);
    }
  }

  async function retry() {
    if (!animation) return;
    setBusy(true);
    try {
      if (animation.generationStatus === "GENERATION_FAILED") {
        const next = await retryAnimationGeneration({
          id: animation.id,
          idempotencyKey: crypto.randomUUID(),
        });
        window.location.assign(`/animations/${next.id}`);
      } else {
        await retryAnimationRender({ id: animation.id });
        await animationQuery.refetch();
      }
      toast({ title: "Retry queued" });
    } catch (error) {
      toast({
        title: "Could not retry",
        description: String(error),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    if (!animation) return;
    setBusy(true);
    try {
      const urls = await getAnimationDownloadUrls({ id: animation.id });
      window.open(urls.mp4Url, "_blank", "noopener,noreferrer");
      window.setTimeout(
        () => window.open(urls.webmUrl, "_blank", "noopener,noreferrer"),
        300,
      );
    } catch (error) {
      toast({
        title: "Downloads are not available",
        description: String(error),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  if (animationQuery.isLoading) {
    return (
      <main className="mx-auto max-w-7xl px-6 py-12 lg:px-8">
        <div className="bg-muted aspect-video animate-pulse rounded-2xl" />
      </main>
    );
  }
  if (!animation) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-24 text-center">
        <h1 className="text-2xl font-semibold">Animation not found</h1>
        <Button asChild className="mt-6">
          <Link to={routes.AnimationsRoute.to}>Back to animations</Link>
        </Button>
      </main>
    );
  }

  const failed =
    animation.generationStatus === "GENERATION_FAILED" ||
    animation.render?.status === "FAILED";

  return (
    <main className="mx-auto max-w-7xl px-6 py-10 lg:px-8 lg:py-14">
      <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
        <Button asChild variant="ghost" className="-ml-3">
          <Link to={routes.AnimationsRoute.to}>
            <ArrowLeft className="mr-2 size-4" /> All animations
          </Link>
        </Button>
        <AnimationStatus
          generationStatus={animation.generationStatus}
          renderStatus={animation.render?.status}
        />
      </div>

      <div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="overflow-hidden">
          <CardContent className="p-4 sm:p-6">
            {animation.html ? (
              <AnimationPreview html={animation.html} title={animation.title} />
            ) : (
              <div className="from-primary/15 to-muted grid aspect-video place-items-center rounded-xl bg-gradient-to-br">
                <div className="text-center">
                  <Sparkles className="text-primary mx-auto size-10 animate-pulse" />
                  <p className="mt-3 font-medium">
                    {failed
                      ? "Preview unavailable"
                      : "Generating your preview…"}
                  </p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Animation details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="flex gap-2">
                <Input
                  aria-label="Animation title"
                  value={title}
                  maxLength={120}
                  onChange={(event) => setTitle(event.target.value)}
                />
                <Button
                  size="icon"
                  variant="outline"
                  disabled={busy || !title.trim()}
                  onClick={saveTitle}
                  aria-label="Save title"
                >
                  <Save className="size-4" />
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <Metric
                  label="Duration"
                  value={`${animation.durationMs / 1000}s`}
                />
                <Metric label="Canvas" value="1080p" />
                <Metric label="FPS" value="30" />
                <Metric label="Model" value={animation.model} />
              </div>
              <div>
                <div className="mb-2 flex justify-between text-xs">
                  <span className="text-muted-foreground">Video render</span>
                  <span>{animation.render?.progress ?? 0}%</span>
                </div>
                <Progress value={animation.render?.progress ?? 0} />
              </div>
              {failed && (
                <div className="bg-destructive/10 text-destructive rounded-lg p-3 text-sm leading-6">
                  {animation.generationErrorMessage ??
                    animation.render?.errorMessage ??
                    "The task failed safely. You can retry it."}
                </div>
              )}
              {failed && (
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={busy}
                  onClick={retry}
                >
                  <RefreshCw className="mr-2 size-4" /> Retry
                </Button>
              )}
              <Button
                className="w-full"
                disabled={busy || animation.render?.status !== "SUCCEEDED"}
                onClick={download}
              >
                <Download className="mr-2 size-4" /> Download MP4 + WebM
              </Button>
              <p className="text-muted-foreground text-center text-xs">
                Download links are private and expire after 15 minutes.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Original prompt</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-muted-foreground whitespace-pre-wrap text-sm leading-6">
                {animation.prompt}
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-muted/60 rounded-lg p-3">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="mt-1 truncate font-medium" title={value}>
        {value}
      </div>
    </div>
  );
}
