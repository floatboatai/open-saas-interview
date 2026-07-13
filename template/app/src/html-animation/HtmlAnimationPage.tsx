import {
  generateHtmlAnimation,
  getHtmlAnimations,
  useQuery,
} from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";

import {
  Code2,
  Copy,
  Loader2,
  Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Textarea } from "../client/components/ui/textarea";
import { ToastAction } from "../client/components/ui/toast";
import { toast } from "../client/hooks/use-toast";
import { cn } from "../client/utils";
import {
  type GenerateHtmlAnimationOutput,
  PROMPT_TRANSFER_KEY,
} from "./htmlAnimation";

const EXAMPLE_PROMPT =
  "A glowing neon loading spinner with pulsing rings on a dark gradient background";

export function HtmlAnimationPage() {
  const [prompt, setPrompt] = useState("");
  const [result, setResult] = useState<GenerateHtmlAnimationOutput | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [showSource, setShowSource] = useState(false);

  const { data: history, refetch } = useQuery(getHtmlAnimations);

  useEffect(() => {
    const transferred = sessionStorage.getItem(PROMPT_TRANSFER_KEY);
    if (transferred) {
      setPrompt(transferred);
      sessionStorage.removeItem(PROMPT_TRANSFER_KEY);
    }
  }, []);

  const handleGenerate = async () => {
    const trimmed = prompt.trim();
    if (trimmed.length < 10) {
      toast({
        title: "Prompt too short",
        description: "Please enter at least 10 characters.",
        variant: "destructive",
      });
      return;
    }

    try {
      setIsGenerating(true);
      const response = await generateHtmlAnimation({ prompt: trimmed });
      setResult(response);
      setShowSource(false);
      await refetch();
    } catch (err) {
      const statusCode =
        err && typeof err === "object" && "statusCode" in err
          ? err.statusCode
          : undefined;
      if (statusCode === 402) {
        toast({
          title: "You are out of credits!",
          style: { minWidth: "400px" },
          action: (
            <ToastAction altText="Go to pricing page" asChild>
              <Link to={routes.PricingPageRoute.to}>Go to pricing</Link>
            </ToastAction>
          ),
        });
      } else {
        toast({
          title: "Generation failed",
          description:
            err instanceof Error ? err.message : "Something went wrong",
          variant: "destructive",
        });
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleUseExample = () => {
    setPrompt(EXAMPLE_PROMPT);
    setResult(null);
  };

  const handleCopyHtml = async (html: string) => {
    await navigator.clipboard.writeText(html);
    toast({ title: "HTML copied to clipboard" });
  };

  const handleLoadHistory = (item: NonNullable<typeof history>[number]) => {
    setPrompt(item.prompt);
    setResult({
      id: item.id,
      prompt: item.prompt,
      title: item.title,
      description: item.description,
      html: item.html,
      createdAt: item.createdAt,
    });
    setShowSource(false);
  };

  const activeHtml = result?.html;

  return (
    <div className="py-10 lg:mt-10">
      <div className="mx-auto max-w-7xl px-6 lg:px-8">
        <div className="mx-auto max-w-4xl text-center">
          <h2 className="text-foreground mt-2 text-4xl font-bold tracking-tight sm:text-5xl">
            <span className="text-primary">HTML</span> Animation Studio
          </h2>
        </div>
        <p className="text-muted-foreground mx-auto mt-6 max-w-2xl text-center text-lg leading-8">
          Describe an animation in plain language and preview a self-contained
          HTML snippet instantly.{" "}
          <Link
            to={routes.PromptOptimizerRoute.to}
            className="text-primary font-medium underline-offset-4 hover:underline"
          >
            Optimize your prompt first
          </Link>{" "}
          for better results.
        </p>

        <Card className="bg-muted/10 mx-auto my-8 max-w-4xl">
          <CardContent className="space-y-6 px-6 py-8">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <CardTitle className="text-base">Animation prompt</CardTitle>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleUseExample}
                >
                  Load example
                </Button>
              </div>
              <Textarea
                data-testid="animation-prompt-input"
                placeholder="e.g. Floating bubbles that rise and pop with soft pastel colors..."
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={4}
                className="resize-y"
              />
              <p className="text-muted-foreground text-xs">
                {prompt.trim().length}/2000 characters
              </p>
            </div>

            <Button
              type="button"
              onClick={handleGenerate}
              disabled={isGenerating || prompt.trim().length < 10}
              className="w-full"
              data-testid="generate-animation-button"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Generating animation...
                </>
              ) : (
                <>
                  <Sparkles className="mr-2 h-4 w-4" />
                  Generate Animation
                </>
              )}
            </Button>

            {result && activeHtml && (
              <div className="space-y-4" data-testid="animation-result">
                <div className="space-y-1">
                  <h3 className="text-foreground text-lg font-semibold">
                    {result.title}
                  </h3>
                  <p className="text-muted-foreground text-sm">
                    {result.description}
                  </p>
                </div>

                <Card className="overflow-hidden">
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b py-3">
                    <CardTitle className="text-sm font-medium">Preview</CardTitle>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setShowSource((v) => !v)}
                      >
                        <Code2 className="mr-1 h-4 w-4" />
                        {showSource ? "Hide source" : "View source"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => handleCopyHtml(activeHtml)}
                      >
                        <Copy className="mr-1 h-4 w-4" />
                        Copy HTML
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    {showSource ? (
                      <pre className="bg-muted/30 max-h-[420px] overflow-auto p-4 text-xs leading-relaxed">
                        <code>{activeHtml}</code>
                      </pre>
                    ) : (
                      <iframe
                        title={result.title}
                        sandbox="allow-scripts"
                        srcDoc={activeHtml}
                        className="bg-background h-[420px] w-full border-0"
                        data-testid="animation-preview"
                      />
                    )}
                  </CardContent>
                </Card>
              </div>
            )}
          </CardContent>
        </Card>

        {history && history.length > 0 && (
          <Card className="mx-auto max-w-4xl">
            <CardHeader>
              <CardTitle className="text-base">Recent animations</CardTitle>
              <CardDescription>
                Click a card to reload a previous generation.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2">
              {history.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleLoadHistory(item)}
                  className={cn(
                    "hover:bg-muted/50 border-border flex flex-col gap-2 rounded-md border p-3 text-left transition-colors",
                    result?.id === item.id && "border-primary/50 bg-primary/5",
                  )}
                >
                  <span className="text-foreground line-clamp-1 text-sm font-medium">
                    {item.title}
                  </span>
                  <span className="text-muted-foreground line-clamp-2 text-xs">
                    {item.description}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {new Date(item.createdAt).toLocaleString()}
                  </span>
                </button>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
