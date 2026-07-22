import { generateAnimation } from "wasp/client/operations";
import type { AnimationRecord } from "wasp/entities";
import { Link, routes } from "wasp/client/router";
import { ArrowRight, Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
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

export function HtmlAnimationPage() {
  const [prompt, setPrompt] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [record, setRecord] = useState<AnimationRecord | null>(null);

  const previewSrcDoc = useMemo(() => record?.html ?? "", [record]);

  const handleGenerate = async () => {
    const trimmed = prompt.trim();
    if (!trimmed) {
      toast({
        title: "请先输入动画 Prompt",
        variant: "destructive",
      });
      return;
    }

    try {
      setIsGenerating(true);
      const created = await generateAnimation({ prompt: trimmed });
      setRecord(created);
    } catch (err) {
      const statusCode =
        err && typeof err === "object" && "statusCode" in err
          ? err.statusCode
          : undefined;
      if (statusCode === 402) {
        toast({
          title: "额度不足",
          description: "请前往定价页购买额度或订阅。",
          style: { minWidth: "400px" },
          action: (
            <ToastAction
              altText="前往定价页购买额度或订阅"
              asChild
            >
              <Link to={routes.PricingPageRoute.to}>
                前往定价页 <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </ToastAction>
          ),
        });
      } else {
        toast({
          title: "生成失败",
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
    <div className="py-8 lg:py-12">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <header className="mb-8 max-w-2xl">
          <h1 className="text-foreground text-3xl font-bold tracking-tight sm:text-4xl">
            <span className="text-primary">HTML</span> 动画
          </h1>
          <p className="text-muted-foreground mt-3 text-base leading-7">
            用动画 Prompt 生成自包含的 CSS HTML 动画，立即沙箱预览并保存为动画记录。
          </p>
        </header>

        <section className="mb-8">
          <Card>
            <CardContent className="space-y-4 p-5 sm:p-6">
              <div className="space-y-2">
                <Label htmlFor="animation-prompt">动画 Prompt</Label>
                <Textarea
                  id="animation-prompt"
                  placeholder="例如：一只橙色小猫从屏幕左侧弹跳到右侧，背景是浅色渐变…"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={6}
                  maxLength={4000}
                  className="min-h-32 resize-y text-[15px] leading-relaxed"
                />
                <p className="text-muted-foreground text-xs">
                  最多 4000 字（{prompt.length}/4000）
                </p>
              </div>
              <Button
                type="button"
                data-testid="generate-animation-button"
                disabled={isGenerating || !prompt.trim()}
                onClick={handleGenerate}
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    生成中…
                  </>
                ) : (
                  "生成动画"
                )}
              </Button>
            </CardContent>
          </Card>
        </section>

        {record && (
          <section className="space-y-4" data-testid="animation-preview-section">
            <Card>
              <CardHeader className="border-b py-3">
                <CardTitle className="text-base">{record.title}</CardTitle>
                <p className="text-muted-foreground mt-1 text-sm">
                  动画 Prompt：{record.prompt}
                </p>
              </CardHeader>
              <CardContent className="p-0">
                <iframe
                  title={record.title}
                  data-testid="animation-preview"
                  srcDoc={previewSrcDoc}
                  sandbox=""
                  className="bg-background h-[420px] w-full border-0"
                />
              </CardContent>
            </Card>
          </section>
        )}
      </div>
    </div>
  );
}
