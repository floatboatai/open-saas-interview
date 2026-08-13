import {
  deleteHtmlAnimation,
  generateHtmlAnimation,
  getHtmlAnimations,
  useQuery,
} from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import type { HtmlAnimation } from "wasp/entities";

import { ArrowRight, Loader2, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Textarea } from "../client/components/ui/textarea";
import { ToastAction } from "../client/components/ui/toast";
import { toast } from "../client/hooks/use-toast";
import { cn } from "../client/utils";

export function AnimationGeneratorPage() {
  return (
    <div className="py-10 lg:mt-10">
      <div className="mx-auto max-w-7xl px-6 lg:px-8">
        <div className="mx-auto max-w-4xl text-center">
          <h2 className="text-foreground mt-2 text-4xl font-bold tracking-tight sm:text-5xl">
            <span className="text-primary">AI</span> Animation Generator
          </h2>
        </div>
        <p className="text-muted-foreground mx-auto mt-6 max-w-2xl text-center text-lg leading-8">
          Describe an animation and AI will build a self-contained HTML/CSS
          animation. Preview it in a sandboxed frame and keep a history of your
          generations.
        </p>
        <AnimationGenerator />
      </div>
    </div>
  );
}

function AnimationGenerator() {
  const [prompt, setPrompt] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [selected, setSelected] = useState<HtmlAnimation | null>(null);

  const { data: animations, isLoading: isAnimationsLoading } =
    useQuery(getHtmlAnimations);

  const handleGenerate = async () => {
    try {
      setIsGenerating(true);
      const animation = await generateHtmlAnimation({ prompt });
      setSelected(animation);
      setPrompt("");
    } catch (err) {
      const statusCode =
        err && typeof err === "object" && "statusCode" in err
          ? err.statusCode
          : undefined;
      if (statusCode === 402) {
        toast({
          title: "⚠️ You are out of credits!",
          style: { minWidth: "400px" },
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

  const handleDelete = async (id: string) => {
    try {
      await deleteHtmlAnimation({ id });
      if (selected?.id === id) {
        setSelected(null);
      }
    } catch (err) {
      toast({
        title: "Error",
        description:
          err instanceof Error ? err.message : "Something went wrong",
        variant: "destructive",
      });
    }
  };

  return (
    <div className="mx-auto mt-8 grid max-w-5xl gap-8 lg:grid-cols-2">
      <div className="space-y-4">
        <Card className="bg-muted/10">
          <CardContent className="space-y-4 px-6 py-6">
            <Textarea
              id="animation-prompt"
              placeholder="e.g. A pulsing neon orb orbiting a dark gradient background"
              value={prompt}
              onChange={(e) => setPrompt(e.currentTarget.value)}
              className="min-h-24"
            />
            <Button
              type="button"
              onClick={handleGenerate}
              disabled={isGenerating || !prompt.trim()}
              className="w-full"
              data-testid="generate-animation-button"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="mr-2 inline-block animate-spin" />
                  Generating...
                </>
              ) : (
                <>
                  <Sparkles className="mr-2 h-4 w-4" />
                  Generate Animation
                </>
              )}
            </Button>
          </CardContent>
        </Card>

        <Card className="bg-muted/10">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">
              {selected ? selected.title : "Preview"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {selected ? (
              <AnimationPreview animation={selected} />
            ) : (
              <div className="text-muted-foreground flex h-64 items-center justify-center text-sm">
                Generate an animation to preview it here
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="bg-muted/10">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">History</CardTitle>
        </CardHeader>
        <CardContent>
          {isAnimationsLoading ? (
            <div className="text-muted-foreground text-sm">Loading...</div>
          ) : animations && animations.length > 0 ? (
            <ul className="space-y-3">
              {animations.map((animation) => (
                <li key={animation.id}>
                  <HistoryItem
                    animation={animation}
                    isSelected={selected?.id === animation.id}
                    onSelect={() => setSelected(animation)}
                    onDelete={() => handleDelete(animation.id)}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-muted-foreground text-sm">
              No animations yet.
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function AnimationPreview({ animation }: { animation: HtmlAnimation }) {
  return (
    <iframe
      title={animation.title}
      // sandbox="allow-scripts" (deliberately WITHOUT allow-same-origin) runs the
      // generated code in an opaque origin, so it can't read the host app's
      // cookies, localStorage or DOM. This is the security boundary for untrusted
      // LLM output. Never add allow-same-origin here.
      sandbox="allow-scripts"
      srcDoc={animation.html}
      referrerPolicy="no-referrer"
      loading="lazy"
      className="h-80 w-full rounded-md border bg-white"
      data-testid="animation-preview"
    />
  );
}

function HistoryItem({
  animation,
  isSelected,
  onSelect,
  onDelete,
}: {
  animation: HtmlAnimation;
  isSelected: boolean;
  onSelect: () => void;
  onDelete: () => void;
}) {
  const formattedDate = new Date(animation.createdAt).toLocaleString();

  return (
    <Card
      className={cn("cursor-pointer p-4", isSelected && "border-primary")}
      onClick={onSelect}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-foreground truncate text-sm font-medium">
            {animation.title}
          </p>
          <p className="text-muted-foreground truncate text-xs">
            {animation.prompt}
          </p>
          <p className="text-muted-foreground mt-1 text-xs italic">
            {formattedDate}
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
          title="Delete animation"
          className="text-destructive hover:text-destructive/80 h-auto p-1"
        >
          <Trash2 size="18" />
        </Button>
      </div>
    </Card>
  );
}
