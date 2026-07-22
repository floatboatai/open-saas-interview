import {
  createExportJob,
  deleteAnimationRecord,
  deleteExportJob,
  getAnimationRecords,
  getExportJobDownloadPayload,
  getExportJobsForAnimation,
  retryExportJob,
  useQuery,
} from "wasp/client/operations";
import type { AnimationRecord, ExportJob } from "wasp/entities";
import { Link, routes } from "wasp/client/router";
import { ArrowRight, Download, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Label } from "../client/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../client/components/ui/select";
import { Textarea } from "../client/components/ui/textarea";
import { ToastAction } from "../client/components/ui/toast";
import { toast } from "../client/hooks/use-toast";
import { cn } from "../client/utils";
import {
  DEFAULT_EXPORT_DURATION,
  DEFAULT_EXPORT_FORMAT,
  DEFAULT_EXPORT_RESOLUTION,
  EXPORT_DURATIONS,
  EXPORT_FORMATS,
  EXPORT_RESOLUTIONS,
  isActiveExportJobStatus,
  resolutionKey,
  type ExportDurationSeconds,
  type ExportFormat,
} from "./exportConstants";
import { generateAnimationWithLongTimeout } from "./generateAnimationClient";

export function HtmlAnimationPage() {
  const [prompt, setPrompt] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [exportFormat, setExportFormat] = useState<ExportFormat>(
    DEFAULT_EXPORT_FORMAT,
  );
  const [exportDuration, setExportDuration] = useState<ExportDurationSeconds>(
    DEFAULT_EXPORT_DURATION,
  );
  const [exportResolutionKey, setExportResolutionKey] = useState(
    resolutionKey(
      DEFAULT_EXPORT_RESOLUTION.width,
      DEFAULT_EXPORT_RESOLUTION.height,
    ),
  );
  const [isCreatingExport, setIsCreatingExport] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [deletingExportId, setDeletingExportId] = useState<string | null>(
    null,
  );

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

  const {
    data: exportJobs = [],
    isLoading: isExportJobsLoading,
    refetch: refetchExportJobs,
  } = useQuery(
    getExportJobsForAnimation,
    { animationRecordId: selectedRecord?.id ?? "" },
    {
      enabled: Boolean(selectedRecord?.id),
      // React Query v4：回调签名是 (data, query)，不是 v5 的 (query)
      refetchInterval: (data: ExportJob[] | undefined) => {
        const jobs = data ?? [];
        return jobs.some((j) => isActiveExportJobStatus(j.status))
          ? 2500
          : false;
      },
    },
  );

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
      const created = await generateAnimationWithLongTimeout({
        prompt: trimmed,
      });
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

  const handleCreateExport = async () => {
    if (!selectedRecord) {
      return;
    }
    const resolution = EXPORT_RESOLUTIONS.find(
      (r) => resolutionKey(r.width, r.height) === exportResolutionKey,
    );
    if (!resolution) {
      toast({
        title: "分辨率无效",
        variant: "destructive",
      });
      return;
    }

    try {
      setIsCreatingExport(true);
      await createExportJob({
        animationRecordId: selectedRecord.id,
        format: exportFormat,
        durationSeconds: exportDuration,
        width: resolution.width,
        height: resolution.height,
      });
      await refetchExportJobs();
      toast({ title: "已创建导出任务" });
    } catch (err) {
      toast({
        title: "创建导出失败",
        description: err instanceof Error ? err.message : "出错了，请稍后重试",
        variant: "destructive",
      });
    } finally {
      setIsCreatingExport(false);
    }
  };

  const handleDownload = async (job: ExportJob) => {
    try {
      setDownloadingId(job.id);
      // 走 Wasp Operation，与其它接口同通道，避免 :3000→:3001 自定义 API 的 CORS/CORP 网络错误
      const payload = await getExportJobDownloadPayload({
        exportJobId: job.id,
      });
      const binary = atob(payload.dataBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: payload.contentType });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download =
        payload.filename ||
        `animation-export-${job.id.slice(0, 8)}.${job.format}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast({
        title: "下载失败",
        description: err instanceof Error ? err.message : "出错了，请稍后重试",
        variant: "destructive",
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleRetryExport = async (job: ExportJob) => {
    try {
      setRetryingId(job.id);
      await retryExportJob({ exportJobId: job.id });
      await refetchExportJobs();
      toast({ title: "已重新排队导出" });
    } catch (err) {
      toast({
        title: "重试失败",
        description: err instanceof Error ? err.message : "出错了，请稍后重试",
        variant: "destructive",
      });
    } finally {
      setRetryingId(null);
    }
  };

  const handleDeleteExport = async (job: ExportJob) => {
    try {
      setDeletingExportId(job.id);
      await deleteExportJob({ exportJobId: job.id });
      await refetchExportJobs();
      toast({ title: "已删除导出任务" });
    } catch (err) {
      toast({
        title: "删除导出任务失败",
        description: err instanceof Error ? err.message : "出错了，请稍后重试",
        variant: "destructive",
      });
    } finally {
      setDeletingExportId(null);
    }
  };

  const hasActiveExport = exportJobs.some((j) =>
    isActiveExportJobStatus(j.status),
  );

  return (
    <div className="py-6 lg:py-10">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <header className="mb-6 flex flex-col gap-1 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <h1 className="text-foreground text-3xl font-bold tracking-tight sm:text-4xl">
              <span className="text-primary">HTML</span> 动画
            </h1>
            <p className="text-muted-foreground mt-2 text-sm leading-6 sm:text-base sm:leading-7">
              生成 CSS 动画、沙箱预览，并可导出为视频（不扣 credit）。
            </p>
          </div>
        </header>

        {/* 生成区：更紧凑，降低首屏占用 */}
        <section className="mb-6">
          <Card>
            <CardContent className="p-4 sm:p-5">
              <div className="space-y-3">
                <div className="flex items-end justify-between gap-3">
                  <Label htmlFor="animation-prompt">动画 Prompt</Label>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {prompt.length}/4000
                  </span>
                </div>
                <Textarea
                  id="animation-prompt"
                  data-testid="animation-prompt-input"
                  placeholder="例如：一只橙色小猫从屏幕左侧弹跳到右侧，背景是浅色渐变…"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={4}
                  maxLength={4000}
                  className="min-h-24 resize-y text-[15px] leading-relaxed"
                />
                <div className="flex flex-wrap items-center justify-end gap-2">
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
                </div>
              </div>
            </CardContent>
          </Card>
        </section>

        {/* 工作区：预览 + 导出 | 记录侧栏 */}
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_17.5rem]">
          <div className="min-w-0 space-y-5">
            {selectedRecord ? (
              <>
                <Card
                  data-testid="animation-preview-section"
                  className="overflow-hidden"
                >
                  <CardHeader className="space-y-1 border-b px-4 py-3 sm:px-5">
                    <CardTitle
                      className="truncate text-base"
                      data-testid="animation-preview-title"
                    >
                      {selectedRecord.title}
                    </CardTitle>
                    <p
                      className="text-muted-foreground line-clamp-2 text-sm break-words"
                      data-testid="animation-preview-prompt"
                      title={selectedRecord.prompt}
                    >
                      {selectedRecord.prompt}
                    </p>
                  </CardHeader>
                  <CardContent className="bg-muted/20 p-0">
                    <iframe
                      title={selectedRecord.title}
                      data-testid="animation-preview"
                      srcDoc={previewSrcDoc}
                      sandbox=""
                      className="bg-background h-[min(52vh,480px)] min-h-[320px] w-full border-0"
                    />
                  </CardContent>
                </Card>

                <Card data-testid="video-export-section">
                  <CardHeader className="border-b px-4 py-3 sm:px-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <CardTitle className="text-base">导出视频</CardTitle>
                        <p className="text-muted-foreground mt-0.5 text-xs sm:text-sm">
                          针对当前预览记录 · 30fps · 不扣 credit
                        </p>
                      </div>
                      {hasActiveExport ? (
                        <span className="bg-primary/10 text-primary inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          导出进行中
                        </span>
                      ) : null}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4 p-4 sm:p-5">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
                      <div className="grid flex-1 gap-3 sm:grid-cols-3">
                        <div className="space-y-1.5">
                          <Label className="text-xs">格式</Label>
                          <Select
                            value={exportFormat}
                            onValueChange={(v) =>
                              setExportFormat(v as ExportFormat)
                            }
                          >
                            <SelectTrigger data-testid="export-format-select">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {EXPORT_FORMATS.map((fmt) => (
                                <SelectItem key={fmt} value={fmt}>
                                  {fmt.toUpperCase()}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs">时长</Label>
                          <Select
                            value={String(exportDuration)}
                            onValueChange={(v) =>
                              setExportDuration(
                                Number(v) as ExportDurationSeconds,
                              )
                            }
                          >
                            <SelectTrigger data-testid="export-duration-select">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {EXPORT_DURATIONS.map((sec) => (
                                <SelectItem key={sec} value={String(sec)}>
                                  {sec} 秒
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs">分辨率</Label>
                          <Select
                            value={exportResolutionKey}
                            onValueChange={setExportResolutionKey}
                          >
                            <SelectTrigger data-testid="export-resolution-select">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {EXPORT_RESOLUTIONS.map((r) => (
                                <SelectItem
                                  key={resolutionKey(r.width, r.height)}
                                  value={resolutionKey(r.width, r.height)}
                                >
                                  {r.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <Button
                        type="button"
                        className="w-full shrink-0 lg:w-auto"
                        data-testid="create-export-job-button"
                        disabled={isCreatingExport}
                        onClick={handleCreateExport}
                      >
                        {isCreatingExport ? (
                          <>
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            提交中…
                          </>
                        ) : (
                          "导出视频"
                        )}
                      </Button>
                    </div>

                    <div
                      className="border-border space-y-2 border-t pt-4"
                      data-testid="export-job-list"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-foreground text-sm font-semibold">
                          导出任务
                        </h3>
                        <span className="text-muted-foreground text-xs tabular-nums">
                          {exportJobs.length} 条
                        </span>
                      </div>
                      {hasActiveExport ? (
                        <div
                          className="border-primary/30 bg-primary/10 text-foreground flex items-center gap-2 rounded-md border px-3 py-2 text-sm"
                          data-testid="export-in-progress-banner"
                        >
                          <Loader2 className="text-primary h-4 w-4 shrink-0 animate-spin" />
                          <span>
                            正在导出，约{" "}
                            {Math.max(
                              ...exportJobs
                                .filter((j) =>
                                  isActiveExportJobStatus(j.status),
                                )
                                .map((j) => j.durationSeconds),
                              5,
                            )}{" "}
                            秒录制 + 封装，请稍候…
                          </span>
                        </div>
                      ) : null}
                      {isExportJobsLoading ? (
                        <p className="text-muted-foreground text-sm">
                          加载导出任务…
                        </p>
                      ) : exportJobs.length === 0 ? (
                        <p className="text-muted-foreground rounded-md border border-dashed px-3 py-6 text-center text-sm">
                          还没有导出任务。选好参数后点「导出视频」。
                        </p>
                      ) : (
                        <ul className="max-h-72 space-y-2 overflow-y-auto pr-0.5">
                          {exportJobs.map((job) => (
                            <ExportJobListItem
                              key={job.id}
                              job={job}
                              downloading={downloadingId === job.id}
                              retrying={retryingId === job.id}
                              deleting={deletingExportId === job.id}
                              onDownload={() => handleDownload(job)}
                              onRetry={() => handleRetryExport(job)}
                              onDelete={() => handleDeleteExport(job)}
                            />
                          ))}
                        </ul>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </>
            ) : (
              <Card>
                <CardContent className="text-muted-foreground flex min-h-[280px] flex-col items-center justify-center gap-2 p-8 text-center text-sm">
                  {isRecordsLoading ? (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin" />
                      加载动画记录…
                    </>
                  ) : (
                    <>
                      <p className="text-foreground font-medium">
                        还没有动画记录
                      </p>
                      <p>在上方输入 Prompt 并生成，即可在此预览与导出。</p>
                    </>
                  )}
                </CardContent>
              </Card>
            )}
          </div>

          <aside
            className="lg:sticky lg:top-20 lg:self-start"
            data-testid="animation-record-list"
          >
            <Card>
              <CardHeader className="border-b px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-sm font-semibold tracking-wide">
                    我的动画记录
                  </CardTitle>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {records.length}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="p-2 sm:p-3">
                {isRecordsLoading ? (
                  <p className="text-muted-foreground px-1 py-4 text-center text-sm">
                    加载中…
                  </p>
                ) : records.length === 0 ? (
                  <p className="text-muted-foreground px-1 py-6 text-center text-sm">
                    暂无记录
                  </p>
                ) : (
                  <ul className="max-h-[min(70vh,36rem)] space-y-2 overflow-y-auto">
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
              </CardContent>
            </Card>
          </aside>
        </div>
      </div>
    </div>
  );
}

function ExportJobListItem({
  job,
  downloading,
  retrying,
  deleting,
  onDownload,
  onRetry,
  onDelete,
}: {
  job: ExportJob;
  downloading: boolean;
  retrying: boolean;
  deleting: boolean;
  onDownload: () => void;
  onRetry: () => void;
  onDelete: () => void;
}) {
  const createdAtLabel = useMemo(
    () =>
      new Intl.DateTimeFormat("zh-CN", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(job.createdAt)),
    [job.createdAt],
  );

  const canDelete = job.status === "succeeded" || job.status === "failed";
  const busy = downloading || retrying || deleting;
  const isActive = isActiveExportJobStatus(job.status);

  return (
    <li
      className={cn(
        "flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between",
        isActive
          ? "border-primary/50 bg-primary/5 ring-primary/20 shadow-sm ring-1"
          : "border-border",
        job.status === "failed" && "border-destructive/40 bg-destructive/5",
        job.status === "succeeded" && "border-emerald-500/30 bg-emerald-500/5",
      )}
      data-testid={`export-job-${job.id}`}
    >
      <div className="min-w-0 space-y-1.5">
        <div className="text-foreground text-sm font-medium">
          {job.format.toUpperCase()} · {job.durationSeconds}s · {job.width}×
          {job.height}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ExportStatusBadge status={job.status} />
          <span className="text-muted-foreground text-xs tabular-nums">
            {createdAtLabel}
          </span>
        </div>
        {isActive ? (
          <p className="text-primary flex items-center gap-1.5 text-xs font-medium">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {job.status === "queued"
              ? "已排队，等待开始录制…"
              : "正在录制并封装视频，请勿关闭页面…"}
          </p>
        ) : null}
        {job.status === "failed" && job.errorMessage ? (
          <p
            className="text-destructive text-xs"
            data-testid={`export-job-error-${job.id}`}
          >
            {job.errorMessage}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {job.status === "succeeded" ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid={`download-export-${job.id}`}
            disabled={busy}
            onClick={onDownload}
          >
            {downloading ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <Download className="mr-1 h-4 w-4" />
            )}
            下载
          </Button>
        ) : null}
        {job.status === "failed" ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid={`retry-export-${job.id}`}
            disabled={busy}
            onClick={onRetry}
          >
            {retrying ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <RotateCcw className="mr-1 h-4 w-4" />
            )}
            重试
          </Button>
        ) : null}
        {canDelete ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-destructive hover:text-destructive/80"
            data-testid={`delete-export-${job.id}`}
            disabled={busy}
            onClick={onDelete}
            title="删除导出任务"
          >
            {deleting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4" />
            )}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function ExportStatusBadge({ status }: { status: string }) {
  const label = exportStatusLabel(status);
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold tracking-wide",
        status === "queued" && "bg-amber-500/15 text-amber-800 dark:text-amber-200",
        status === "processing" &&
          "bg-primary/15 text-primary",
        status === "succeeded" &&
          "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200",
        status === "failed" && "bg-destructive/15 text-destructive",
      )}
      data-testid={`export-status-${status}`}
    >
      {status === "processing" ? (
        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
      ) : null}
      {label}
    </span>
  );
}

function exportStatusLabel(status: string): string {
  switch (status) {
    case "queued":
      return "排队中";
    case "processing":
      return "处理中";
    case "succeeded":
      return "已成功";
    case "failed":
      return "失败";
    default:
      return status;
  }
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
