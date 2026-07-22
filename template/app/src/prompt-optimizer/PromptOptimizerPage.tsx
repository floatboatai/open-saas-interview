import { optimizePrompt } from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";
import { ArrowRight, Check, Copy, Loader2 } from "lucide-react";
import { useState } from "react";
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
import { cn } from "../client/utils";
import {
  SCORE_DIMENSIONS,
  type OptimizationResult,
  type Scorecard,
} from "./optimization";

export function PromptOptimizerPage() {
  const [prompt, setPrompt] = useState("");
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [result, setResult] = useState<OptimizationResult | null>(null);

  const handleOptimize = async () => {
    const trimmed = prompt.trim();
    if (!trimmed) {
      toast({
        title: "请先输入 Prompt",
        variant: "destructive",
      });
      return;
    }

    try {
      setIsOptimizing(true);
      const optimization = await optimizePrompt({ prompt: trimmed });
      setResult(optimization);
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
          title: "优化失败",
          description:
            err instanceof Error ? err.message : "Something went wrong",
          variant: "destructive",
        });
      }
    } finally {
      setIsOptimizing(false);
    }
  };

  return (
    <div className="py-8 lg:py-12">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <header className="mb-8 max-w-2xl">
          <h1 className="text-foreground text-3xl font-bold tracking-tight sm:text-4xl">
            <span className="text-primary">Prompt</span> 优化器
          </h1>
          <p className="text-muted-foreground mt-3 text-base leading-7">
            改写并评分：对比优化前后在清晰度、具体性、约束完整性、可执行性上的表现。优化正文与原文同语言。
          </p>
        </header>

        <section className="mb-8">
          <Card>
            <CardContent className="space-y-4 p-5 sm:p-6">
              <div className="space-y-2">
                <Label htmlFor="original-prompt">原始 Prompt</Label>
                <Textarea
                  id="original-prompt"
                  placeholder="粘贴或输入你想优化的 Prompt（中文会保持中文输出）…"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={6}
                  className="min-h-32 resize-y text-[15px] leading-relaxed"
                />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  disabled={isOptimizing || !prompt.trim()}
                  onClick={handleOptimize}
                >
                  {isOptimizing ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      优化中…
                    </>
                  ) : (
                    "优化 Prompt"
                  )}
                </Button>
                {result && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={isOptimizing}
                    onClick={() => setResult(null)}
                  >
                    清除结果
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </section>

        {result && <OptimizationComparison result={result} />}
      </div>
    </div>
  );
}

function OptimizationComparison({ result }: { result: OptimizationResult }) {
  return (
    <div className="space-y-6">
      <OverallBanner
        before={result.originalScores.overall}
        after={result.optimizedScores.overall}
      />

      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <PromptPanel title="优化前" prompt={result.originalPrompt} />
        <PromptPanel
          title="优化后"
          prompt={result.optimizedPrompt}
          highlight
          copyable
        />
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">维度评分</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-border bg-muted/40 border-y">
                  <th className="text-muted-foreground px-5 py-3 font-medium">
                    维度
                  </th>
                  <th className="text-muted-foreground px-5 py-3 font-medium">
                    优化前
                  </th>
                  <th className="text-muted-foreground px-5 py-3 font-medium">
                    优化后
                  </th>
                  <th className="text-muted-foreground px-5 py-3 font-medium">
                    变化
                  </th>
                </tr>
              </thead>
              <tbody>
                {SCORE_DIMENSIONS.map(({ key, label }) => (
                  <DimensionTableRow
                    key={key}
                    label={label}
                    before={result.originalScores[key]}
                    after={result.optimizedScores[key]}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function OverallBanner({ before, after }: { before: number; after: number }) {
  const delta = after - before;
  return (
    <div className="border-primary/20 bg-primary/5 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-4">
      <div>
        <div className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
          综合分
        </div>
        <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
          {before}
          <span className="text-muted-foreground mx-2 text-lg font-normal">
            →
          </span>
          {after}
        </div>
      </div>
      <ScoreDeltaBadge before={before} after={after} large />
      {delta !== 0 && (
        <p className="text-muted-foreground w-full text-sm sm:w-auto">
          {delta > 0
            ? "优化后综合表现提升"
            : "优化后综合分略降，可再改原文重试"}
        </p>
      )}
    </div>
  );
}

function PromptPanel({
  title,
  prompt,
  highlight = false,
  copyable = false,
}: {
  title: string;
  prompt: string;
  highlight?: boolean;
  copyable?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast({
        title: "复制失败",
        variant: "destructive",
      });
    }
  };

  return (
    <Card
      className={cn(
        "flex h-full flex-col overflow-hidden",
        highlight && "border-primary/40 ring-primary/15 ring-1",
      )}
    >
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 border-b py-3">
        <CardTitle className="text-sm font-semibold">{title}</CardTitle>
        {copyable && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 px-2"
            onClick={handleCopy}
          >
            {copied ? (
              <>
                <Check className="mr-1 h-3.5 w-3.5" />
                已复制
              </>
            ) : (
              <>
                <Copy className="mr-1 h-3.5 w-3.5" />
                复制
              </>
            )}
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex-1 p-4 sm:p-5">
        <pre className="text-foreground max-h-[28rem] overflow-auto whitespace-pre-wrap break-words font-sans text-[15px] leading-7">
          {prompt}
        </pre>
      </CardContent>
    </Card>
  );
}

function DimensionTableRow({
  label,
  before,
  after,
}: {
  label: string;
  before: Scorecard["clarity"];
  after: Scorecard["clarity"];
}) {
  return (
    <tr className="border-border/80 border-b last:border-b-0">
      <td className="text-foreground px-5 py-4 align-top font-medium">
        {label}
      </td>
      <td className="px-5 py-4 align-top">
        <ScoreCell score={before.score} rationale={before.rationale} />
      </td>
      <td className="px-5 py-4 align-top">
        <ScoreCell score={after.score} rationale={after.rationale} emphasize />
      </td>
      <td className="px-5 py-4 align-top">
        <ScoreDeltaBadge before={before.score} after={after.score} />
      </td>
    </tr>
  );
}

function ScoreCell({
  score,
  rationale,
  emphasize = false,
}: {
  score: number;
  rationale: string;
  emphasize?: boolean;
}) {
  return (
    <div className="space-y-1">
      <div
        className={cn(
          "text-lg font-semibold tabular-nums",
          emphasize ? "text-primary" : "text-foreground",
        )}
      >
        {score}
        <span className="text-muted-foreground text-xs font-normal"> / 10</span>
      </div>
      <p className="text-muted-foreground max-w-xs text-xs leading-5">
        {rationale}
      </p>
    </div>
  );
}

function ScoreDeltaBadge({
  before,
  after,
  large = false,
}: {
  before: number;
  after: number;
  large?: boolean;
}) {
  const delta = after - before;
  const label = delta > 0 ? `+${delta}` : delta < 0 ? `${delta}` : "持平";

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-1 font-medium tabular-nums",
        large ? "text-sm" : "text-xs",
        delta > 0 && "bg-success/15 text-success",
        delta < 0 && "bg-destructive/15 text-destructive",
        delta === 0 && "bg-muted text-muted-foreground",
      )}
    >
      {label}
    </span>
  );
}
