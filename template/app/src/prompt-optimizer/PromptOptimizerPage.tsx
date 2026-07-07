import { useState } from "react";
import {
  getPromptOptimizations,
  optimizePrompt,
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
import { toast } from "../client/hooks/use-toast";
import { type PromptOptimizationResult } from "./schemas";

export function PromptOptimizerPage() {
  const [prompt, setPrompt] = useState("");
  const [result, setResult] = useState<PromptOptimizationResult | null>(null);
  const [isOptimizing, setIsOptimizing] = useState(false);
  const { data: history, refetch } = useQuery(getPromptOptimizations);

  async function handleOptimize() {
    if (!prompt.trim()) {
      return;
    }

    setIsOptimizing(true);
    try {
      const optimized = await optimizePrompt({
        prompt,
        idempotencyKey: crypto.randomUUID(),
      });
      setResult(optimized);
      await refetch();
    } catch (error) {
      toast({
        title: "Prompt optimization failed",
        description:
          error instanceof Error ? error.message : "Unknown error occurred.",
        variant: "destructive",
      });
    } finally {
      setIsOptimizing(false);
    }
  }

  return (
    <div className="py-10 lg:mt-10">
      <div className="mx-auto max-w-5xl px-6 lg:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <h2 className="text-foreground mt-2 text-4xl font-bold tracking-tight sm:text-5xl">
            Prompt Optimizer
          </h2>
          <p className="text-muted-foreground mx-auto mt-6 max-w-2xl text-lg leading-8">
            Rewrite prompts for clarity, specificity, and safety before sending
            them to other AI features.
          </p>
        </div>

        <Card className="bg-muted/10 my-8">
          <CardContent className="space-y-6 px-6 py-8">
            <div className="space-y-2">
              <Label htmlFor="prompt">Original prompt</Label>
              <Textarea
                id="prompt"
                rows={6}
                value={prompt}
                onChange={(event) => setPrompt(event.currentTarget.value)}
                placeholder="Describe what you want the AI to generate..."
              />
            </div>
            <Button onClick={handleOptimize} disabled={isOptimizing || !prompt.trim()}>
              {isOptimizing ? "Optimizing..." : "Optimize prompt"}
            </Button>
          </CardContent>
        </Card>

        {result && (
          <Card className="mb-8">
            <CardHeader>
              <CardTitle>Optimized result</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <p className="text-muted-foreground mb-2 text-sm">Optimized prompt</p>
                <p className="whitespace-pre-wrap">{result.optimizedPrompt}</p>
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <ScoreCard label="Clarity" value={result.clarityScore} />
                <ScoreCard label="Specificity" value={result.specificityScore} />
                <ScoreCard label="Safety" value={result.safetyScore} />
              </div>
              {result.suggestions && (
                <div>
                  <p className="text-muted-foreground mb-2 text-sm">Suggestions</p>
                  <p className="whitespace-pre-wrap">{result.suggestions}</p>
                </div>
              )}
              <Button asChild>
                <Link
                  to={routes.HtmlAnimationRoute.to}
                  state={{ prompt: result.optimizedPrompt }}
                >
                  Generate HTML animation with this prompt
                </Link>
              </Button>
            </CardContent>
          </Card>
        )}

        {history && history.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Recent optimizations</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {history.map((item) => (
                <div key={item.id} className="border-border rounded-md border p-4">
                  <p className="text-muted-foreground mb-2 text-xs">
                    {new Date(item.createdAt).toLocaleString()}
                  </p>
                  <p className="mb-2 line-clamp-2 text-sm">{item.originalPrompt}</p>
                  <p className="line-clamp-3 text-sm">{item.optimizedPrompt}</p>
                  <Button asChild variant="outline" size="sm" className="mt-3">
                    <Link
                      to={routes.HtmlAnimationRoute.to}
                      state={{ prompt: item.optimizedPrompt }}
                    >
                      Use in HTML Animation
                    </Link>
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

function ScoreCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="border-border rounded-md border p-4">
      <p className="text-muted-foreground text-sm">{label}</p>
      <p className="text-foreground text-2xl font-semibold">{value}/10</p>
    </div>
  );
}
