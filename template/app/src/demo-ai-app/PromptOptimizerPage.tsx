import { optimizePrompt, useQuery, getPromptOptimizations } from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";

import {
  ArrowRight,
  Copy,
  Loader2,
  Sparkles,
  Wand2,
} from "lucide-react";
import { useState } from "react";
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
import type { OptimizePromptOutput } from "./promptOptimizer";
import type { PromptScore } from "./promptOptimizer";
import { PROMPT_TRANSFER_KEY } from "../html-animation/htmlAnimation";

const EXAMPLE_PROMPT =
  "help me plan my day with some tasks i need to do for work and also maybe exercise";

export function PromptOptimizerPage() {
  const [prompt, setPrompt] = useState("");
  const [result, setResult] = useState<OptimizePromptOutput | null>(null);
  const [isOptimizing, setIsOptimizing] = useState(false);

  const { data: history } = useQuery(getPromptOptimizations);

  const handleOptimize = async () => {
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
      setIsOptimizing(true);
      const response = await optimizePrompt({ prompt: trimmed });
      setResult(response);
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
              <Link to={routes.PricingPageRoute.to}>
                Go to pricing <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </ToastAction>
          ),
        });
      } else {
        toast({
          title: "Optimization failed",
          description:
            err instanceof Error ? err.message : "Something went wrong",
          variant: "destructive",
        });
      }
    } finally {
      setIsOptimizing(false);
    }
  };

  const handleUseExample = () => {
    setPrompt(EXAMPLE_PROMPT);
    setResult(null);
  };

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    toast({ title: "Copied to clipboard" });
  };

  const handleLoadHistory = (content: string) => {
    try {
      const parsed = JSON.parse(content) as OptimizePromptOutput;
      setPrompt(parsed.originalPrompt);
      setResult(parsed);
    } catch {
      toast({
        title: "Could not load history item",
        variant: "destructive",
      });
    }
  };

  return (
    <div className="py-10 lg:mt-10">
      <div className="mx-auto max-w-7xl px-6 lg:px-8">
        <div className="mx-auto max-w-4xl text-center">
          <h2 className="text-foreground mt-2 text-4xl font-bold tracking-tight sm:text-5xl">
            <span className="text-primary">Prompt</span> Optimizer
          </h2>
        </div>
        <p className="text-muted-foreground mx-auto mt-6 max-w-2xl text-center text-lg leading-8">
          Rewrite and score your prompts before sending them to AI. Compare
          clarity, specificity, and actionability side by side.
        </p>

        <Card className="bg-muted/10 mx-auto my-8 max-w-4xl">
          <CardContent className="space-y-6 px-6 py-8">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <CardTitle className="text-base">Your prompt</CardTitle>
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
                data-testid="prompt-input"
                placeholder="Enter a prompt to optimize (min 10 characters)..."
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={5}
                className="resize-y"
              />
              <p className="text-muted-foreground text-xs">
                {prompt.trim().length}/2000 characters
              </p>
            </div>

            <Button
              type="button"
              onClick={handleOptimize}
              disabled={isOptimizing || prompt.trim().length < 10}
              className="w-full"
              data-testid="optimize-prompt-button"
            >
              {isOptimizing ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Optimizing...
                </>
              ) : (
                <>
                  <Sparkles className="mr-2 h-4 w-4" />
                  Optimize Prompt
                </>
              )}
            </Button>

            {result && (
              <div className="space-y-6" data-testid="optimization-result">
                <ScoreComparison
                  original={result.originalScores}
                  optimized={result.optimizedScores}
                />

                <div className="grid gap-4 md:grid-cols-2">
                  <PromptPanel
                    title="Original"
                    prompt={result.originalPrompt}
                    onCopy={() => handleCopy(result.originalPrompt)}
                  />
                  <PromptPanel
                    title="Optimized"
                    prompt={result.optimizedPrompt}
                    onCopy={() => handleCopy(result.optimizedPrompt)}
                    highlighted
                  />
                </div>

                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base">What improved</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="text-muted-foreground list-inside list-disc space-y-2 text-sm">
                      {result.improvements.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>

                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  asChild
                  data-testid="use-for-animation-button"
                >
                  <Link
                    to={routes.HtmlAnimationRoute.to}
                    onClick={() => {
                      if (result) {
                        sessionStorage.setItem(
                          PROMPT_TRANSFER_KEY,
                          result.optimizedPrompt,
                        );
                      }
                    }}
                  >
                    <Wand2 className="mr-2 h-4 w-4" />
                    Generate HTML animation with optimized prompt
                  </Link>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {history && history.length > 0 && (
          <Card className="mx-auto max-w-4xl">
            <CardHeader>
              <CardTitle className="text-base">Recent optimizations</CardTitle>
              <CardDescription>
                Click a row to reload a previous comparison.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {history.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleLoadHistory(item.content)}
                  className="hover:bg-muted/50 border-border flex w-full flex-col gap-1 rounded-md border p-3 text-left transition-colors"
                >
                  <span className="text-foreground line-clamp-1 text-sm font-medium">
                    {item.originalPrompt}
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

function ScoreComparison({
  original,
  optimized,
}: {
  original: PromptScore;
  optimized: PromptScore;
}) {
  const dimensions: { key: keyof PromptScore; label: string }[] = [
    { key: "clarity", label: "Clarity" },
    { key: "specificity", label: "Specificity" },
    { key: "actionability", label: "Actionability" },
    { key: "overall", label: "Overall" },
  ];

  return (
    <Card data-testid="score-comparison">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Quality scores</CardTitle>
        <CardDescription>0–10 scale, higher is better</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {dimensions.map(({ key, label }) => {
          const delta = optimized[key] - original[key];
          return (
            <div key={key} className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium">{label}</span>
                <span
                  className={cn(
                    "text-xs font-semibold",
                    delta > 0 && "text-success",
                    delta < 0 && "text-destructive",
                    delta === 0 && "text-muted-foreground",
                  )}
                >
                  {delta > 0 ? "+" : ""}
                  {delta.toFixed(1)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <ScoreBar label="Before" value={original[key]} />
                <ScoreBar label="After" value={optimized[key]} accent />
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

function ScoreBar({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: number;
  accent?: boolean;
}) {
  const percent = Math.min(100, (value / 10) * 100);

  return (
    <div className="space-y-1">
      <div className="text-muted-foreground flex justify-between text-xs">
        <span>{label}</span>
        <span>{value.toFixed(1)}</span>
      </div>
      <div className="bg-muted h-2 overflow-hidden rounded-full">
        <div
          className={cn(
            "h-full rounded-full transition-all",
            accent ? "bg-primary" : "bg-muted-foreground/40",
          )}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function PromptPanel({
  title,
  prompt,
  onCopy,
  highlighted = false,
}: {
  title: string;
  prompt: string;
  onCopy: () => void;
  highlighted?: boolean;
}) {
  return (
    <Card
      className={cn(
        highlighted && "border-primary/40 bg-primary/5",
      )}
    >
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="text-base">{title}</CardTitle>
        <Button type="button" variant="ghost" size="sm" onClick={onCopy}>
          <Copy className="h-4 w-4" />
        </Button>
      </CardHeader>
      <CardContent>
        <p className="text-muted-foreground whitespace-pre-wrap text-sm leading-relaxed">
          {prompt}
        </p>
      </CardContent>
    </Card>
  );
}
