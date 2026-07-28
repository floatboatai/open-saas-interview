import { ArrowRight, Loader2, Play } from "lucide-react";
import { useState } from "react";
import { getHtmlAnimations, useQuery } from "wasp/client/operations";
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
                className="flex items-center justify-between gap-4 border-b pb-3 last:border-b-0"
              >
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
