import {
  deleteAnimationRecord,
  generateAnimation,
  getAnimationRecords,
  useQuery,
} from "wasp/client/operations";
import type { AnimationRecord } from "wasp/entities";
import { Link, routes } from "wasp/client/router";
import { ArrowRight, Loader2, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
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

export function HtmlAnimationPage() {
  const [prompt, setPrompt] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const {
    data: records = [],
    isLoading: isRecordsLoading,
    refetch: refetchRecords,
  } = useQuery(getAnimationRecords);

  // 选中记录：优先 selectedId，否则取列表第一条
  const selectedRecord = useMemo(() => {
    if (records.length === 0) {
      return null;
    }
    if (selectedId) {
      return records.find((r) => r.id === selectedId) ?? records[0] ?? null;
    }
    return records[0] ?? null;
  }, [records, selectedId]);

  // 列表变化后校正选中项（删除当前项时回退到最新一条）
  useEffect(() => {
    if (records.length === 0) {
      setSelectedId(null);
      return;
    }
    if (selectedId && !records.some((r) => r.id === selectedId)) {
      setSelectedId(records[0]?.id ?? null);
    }
  }, [records, selectedId]);

  const previewSrcDoc = useMemo(
    () => selectedRecord?.html ?? "",
    [selectedRecord],
  );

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
      await refetchRecords();
      setSelectedId(created.id);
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
            <ToastAction altText="前往定价页购买额度或订阅" asChild>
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
            err instanceof Error ? err.message : "出错了，请稍后重试",
          variant: "destructive",
        });
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      setDeletingId(id);
      await deleteAnimationRecord({ id });
      await refetchRecords();
      toast({ title: "已删除动画记录" });
    } catch (err) {
      toast({
        title: "删除失败",
        description: err instanceof Error ? err.message : "出错了，请稍后重试",
        variant: "destructive",
      });
    } finally {
      setDeletingId(null);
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
                  data-testid="animation-prompt-input"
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

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <section className="min-w-0 space-y-4">
            {selectedRecord ? (
              <Card data-testid="animation-preview-section">
                <CardHeader className="border-b py-3">
                  <CardTitle
                    className="text-base"
                    data-testid="animation-preview-title"
                  >
                    {selectedRecord.title}
                  </CardTitle>
                  <p
                    className="text-muted-foreground mt-1 text-sm whitespace-pre-wrap break-words"
                    data-testid="animation-preview-prompt"
                  >
                    动画 Prompt：{selectedRecord.prompt}
                  </p>
                </CardHeader>
                <CardContent className="p-0">
                  <iframe
                    title={selectedRecord.title}
                    data-testid="animation-preview"
                    srcDoc={previewSrcDoc}
                    sandbox=""
                    className="bg-background h-[420px] w-full border-0"
                  />
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="text-muted-foreground p-6 text-sm">
                  {isRecordsLoading
                    ? "加载动画记录…"
                    : "还没有动画记录。生成一条后即可在此预览。"}
                </CardContent>
              </Card>
            )}
          </section>

          <aside className="space-y-3" data-testid="animation-record-list">
            <h2 className="text-foreground text-sm font-semibold tracking-wide">
              我的动画记录
            </h2>
            {isRecordsLoading ? (
              <p className="text-muted-foreground text-sm">加载中…</p>
            ) : records.length === 0 ? (
              <p className="text-muted-foreground text-sm">暂无记录</p>
            ) : (
              <ul className="max-h-[32rem] space-y-2 overflow-y-auto">
                {records.map((item) => (
                  <AnimationRecordListItem
                    key={item.id}
                    record={item}
                    selected={selectedRecord?.id === item.id}
                    deleting={deletingId === item.id}
                    onSelect={() => setSelectedId(item.id)}
                    onDelete={() => handleDelete(item.id)}
                  />
                ))}
              </ul>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}

function AnimationRecordListItem({
  record,
  selected,
  deleting,
  onSelect,
  onDelete,
}: {
  record: AnimationRecord;
  selected: boolean;
  deleting: boolean;
  onSelect: () => void;
  onDelete: () => void;
}) {
  const createdAtLabel = useMemo(
    () =>
      new Intl.DateTimeFormat("zh-CN", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(record.createdAt)),
    [record.createdAt],
  );

  return (
    <li>
      <div
        className={cn(
          "flex items-start gap-2 rounded-lg border p-3 transition-colors",
          selected
            ? "border-primary/40 bg-primary/5 ring-primary/15 ring-1"
            : "border-border hover:bg-muted/40",
        )}
      >
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          data-testid={`animation-record-${record.id}`}
          onClick={onSelect}
        >
          <div className="text-foreground truncate text-sm font-medium">
            {record.title}
          </div>
          <div className="text-muted-foreground mt-1 text-xs tabular-nums">
            {createdAtLabel}
          </div>
        </button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive/80 h-8 w-8 shrink-0 p-0"
          title="删除动画记录"
          disabled={deleting}
          data-testid={`delete-animation-${record.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
        >
          {deleting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Trash2 className="h-4 w-4" />
          )}
        </Button>
      </div>
    </li>
  );
}
