import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { logout } from "wasp/client/auth";
import {
  cancelAnimationExport,
  createAnimationExport,
  deleteHtmlAnimation,
  generateHtmlAnimation,
  getAnimationExportDownloadUrl,
  getAnimationStudioData,
  retryAnimationExport,
  useQuery,
} from "wasp/client/operations";
import { IconSprite } from "./IconSprite";
import "./animationPrototype.css";
import {
  ANIMATION_CATEGORIES,
  ASPECT_RATIOS,
  CANVAS_DIMENSIONS,
  DAILY_SUBSCRIBED_ATTEMPT_LIMIT,
  EXPORT_FORMATS,
  EXPORT_FPS_OPTIONS,
  EXPORT_RESOLUTIONS,
  GENERATION_DURATION_OPTIONS,
  MAX_EXPORT_LOOPS,
  MIN_EXPORT_LOOPS,
  type AnimationCategory,
  type AspectRatio,
  type ExportFormat,
  type ExportFps,
  type ExportResolution,
  type GeneratedArtifact,
} from "./contract";
import { buildSafeAnimationDocument } from "./safeDocument";
import type {
  AnimationExportDTO,
  AnimationStudioData,
  HtmlAnimationDTO,
} from "./types";

type StudioView = "studio" | "assets" | "queue";
type StudioMode = "demo" | "production";
type ToastKind = "ok" | "warn" | "err" | "info";
type ToastAction = { label: string; onClick: () => void };
const ACTIVE = ["QUEUED", "RENDERING", "ENCODING", "CANCELING"];
const STEPS = [
  "任务排队",
  "解析营销意图",
  "生成 Motion Brief",
  "编写动画代码",
  "渲染与安全校验",
];
const CATEGORY_LABEL: Record<AnimationCategory, string> = {
  ecom: "电商大促",
  brand: "品牌发布",
  social: "社交媒体信息流",
  site: "官网 Hero Banner",
  mail: "邮件头图",
};
const RATIO_CLASS: Record<AspectRatio, string> = {
  "16:9": "r169",
  "9:16": "r916",
  "1:1": "r11",
};
const RESOLUTION_LABEL: Record<ExportResolution, string> = {
  LOW: "1280×720",
  STANDARD: "1920×1080",
  HIGH: "2560×1440",
};

function cx(...classes: Array<string | false | undefined>) {
  return classes.filter(Boolean).join(" ");
}

export function AnimationStudioPage() {
  const studio = useQuery(getAnimationStudioData, undefined, {
    refetchInterval: (data: AnimationStudioData | undefined) =>
      data?.animations.some(
        (item: HtmlAnimationDTO) => item.status === "PENDING",
      ) ||
      data?.exports.some((item: AnimationExportDTO) =>
        ACTIVE.includes(item.status),
      )
        ? 2000
        : false,
  });
  const [view, setView] = useState<StudioView>("studio");
  const [mode, setMode] = useState<StudioMode>("demo");
  const [annot, setAnnot] = useState(false);
  const [showDemoMenu, setShowDemoMenu] = useState(false);
  const [originalPrompt, setOriginalPrompt] = useState("");
  const [optimizedPrompt, setOptimizedPrompt] = useState("");
  const [useOptimized, setUseOptimized] = useState(true);
  const [prompt, setPrompt] = useState("");
  const [category, setCategory] = useState<AnimationCategory>("ecom");
  const [ratio, setRatio] = useState<AspectRatio>("16:9");
  const [duration, setDuration] = useState(10);
  const [loop, setLoop] = useState(true);
  const [loading, setLoading] = useState(false);
  const [pendingRequestKey, setPendingRequestKey] = useState<string | null>(
    null,
  );
  const [step, setStep] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [assetDetailId, setAssetDetailId] = useState<string | null>(null);
  const [replayKey, setReplayKey] = useState(0);
  const [assetView, setAssetView] = useState<"list" | "grid">("list");
  const [filter, setFilter] = useState<"all" | AnimationCategory>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"recent" | "old">("recent");
  const [deleteTarget, setDeleteTarget] = useState<HtmlAnimationDTO | null>(
    null,
  );
  const [queueFilter, setQueueFilter] = useState<
    "all" | "active" | "done" | "fail"
  >("all");
  const [showQueueHow, setShowQueueHow] = useState(false);
  const [dismissedExportIds, setDismissedExportIds] = useState<Set<string>>(
    new Set<string>(),
  );
  const [openExportId, setOpenExportId] = useState<string | null>(null);
  const [codeAsset, setCodeAsset] = useState<HtmlAnimationDTO | null>(null);
  const [exportTarget, setExportTarget] = useState<HtmlAnimationDTO | null>(
    null,
  );
  const [format, setFormat] = useState<ExportFormat>("MP4");
  const [resolution, setResolution] = useState<ExportResolution>("STANDARD");
  const [fps, setFps] = useState<ExportFps>(30);
  const [loops, setLoops] = useState(2);
  const [submitting, setSubmitting] = useState(false);
  const [toasts, setToasts] = useState<
    {
      id: number;
      kind: ToastKind;
      text: string;
      action?: ToastAction;
    }[]
  >([]);

  useEffect(() => {
    document.body.classList.toggle("annot-on", annot);
    return () => document.body.classList.remove("annot-on");
  }, [annot]);

  useEffect(() => {
    if (!showDemoMenu) return;
    const close = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        !target?.closest("#pop") &&
        !target?.closest('[title="评审辅助：切换关键状态"]')
      ) {
        setShowDemoMenu(false);
      }
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [showDemoMenu]);

  useEffect(() => {
    if (!loading) return;
    const timer = setInterval(
      () => setStep((value) => Math.min(4, value + 1)),
      2500,
    );
    return () => clearInterval(timer);
  }, [loading]);

  const animations = useMemo(
    () => studio.data?.animations ?? [],
    [studio.data?.animations],
  );
  const exports = useMemo(
    () => studio.data?.exports ?? [],
    [studio.data?.exports],
  );
  const selected = animations.find((item) => item.id === selectedId) ?? null;
  const assetDetail =
    animations.find((item) => item.id === assetDetailId) ?? null;
  const queueExports = exports.filter(
    (item) => !dismissedExportIds.has(item.id),
  );
  const activeCount = queueExports.filter((item) =>
    ACTIVE.includes(item.status),
  ).length;
  const visibleAnimations = animations
    .filter((item) => item.status === "SUCCEEDED")
    .filter((item) => (filter === "all" ? true : item.category === filter))
    .filter(
      (item) =>
        !search ||
        `${item.title}${item.originalPrompt}`
          .toLowerCase()
          .includes(search.toLowerCase()),
    )
    .sort((a, b) =>
      sort === "recent"
        ? b.createdAt.getTime() - a.createdAt.getTime()
        : a.createdAt.getTime() - b.createdAt.getTime(),
    );
  const queueCounts = {
    all: queueExports.length,
    active: queueExports.filter((item) => ACTIVE.includes(item.status)).length,
    done: queueExports.filter(
      (item) => item.status === "SUCCEEDED" || item.status === "CANCELED",
    ).length,
    fail: queueExports.filter((item) => item.status === "FAILED").length,
  };
  const visibleExports = queueExports.filter((item) => {
    if (queueFilter === "active") return ACTIVE.includes(item.status);
    if (queueFilter === "done")
      return item.status === "SUCCEEDED" || item.status === "CANCELED";
    if (queueFilter === "fail") return item.status === "FAILED";
    return true;
  });
  const canvas = CANVAS_DIMENSIONS[ratio].STANDARD;

  useEffect(() => {
    if (!pendingRequestKey) return;
    const animation = animations.find(
      (item) => item.requestKey === pendingRequestKey,
    );
    if (!animation || animation.status === "PENDING") return;

    setPendingRequestKey(null);
    setLoading(false);
    setStep(0);

    if (animation.status === "SUCCEEDED") {
      setSelectedId(animation.id);
      setReplayKey((value) => value + 1);
      toast(`已生成「${animation.title}」· 消耗 1 次额度`, "ok");
      return;
    }

    toast(animation.error ?? "生成失败，额度已退回", "err");
  }, [animations, pendingRequestKey]);

  const completedExportSeen = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!studio.data) return;
    const completed = exports.filter((item) => item.status === "SUCCEEDED");
    if (completedExportSeen.current.size === 0) {
      completed.forEach((item) => completedExportSeen.current.add(item.id));
      return;
    }
    completed.forEach((item) => {
      if (completedExportSeen.current.has(item.id)) return;
      completedExportSeen.current.add(item.id);
      const animation = animations.find(
        (entry) => entry.id === item.animationId,
      );
      toast(
        `导出完成：${animation?.title ?? "动画资产"} · ${item.format} ${bytes(
          item.fileSizeBytes,
        )}`,
        "ok",
        { label: "查看队列", onClick: () => setView("queue") },
      );
    });
  }, [animations, exports, studio.data]);

  function toast(text: string, kind: ToastKind = "info", action?: ToastAction) {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, kind, text, action }]);
    setTimeout(
      () => setToasts((current) => current.filter((item) => item.id !== id)),
      4600,
    );
  }

  function openAssetDetail(animation: HtmlAnimationDTO) {
    openAssetDetailById(animation.id);
  }

  function openAssetDetailById(animationId: string) {
    // Asset detail selection is view-local. It must not replace the studio's
    // current generated animation or leak an old asset into the empty studio.
    setAssetDetailId(animationId);
    setView("assets");
  }

  function closeAssetDetail() {
    setAssetDetailId(null);
  }

  function clearFinishedExports() {
    setDismissedExportIds((current) => {
      const next = new Set(current);
      exports
        .filter(
          (item) =>
            item.status === "SUCCEEDED" ||
            item.status === "FAILED" ||
            item.status === "CANCELED",
        )
        .forEach((item) => next.add(item.id));
      return next;
    });
  }

  async function generate() {
    if (prompt.trim().length < 20)
      return toast("请补充营销意图，至少 20 个字符", "warn");

    const requestKey = crypto.randomUUID();
    let waitingForServerCompletion = false;
    setLoading(true);
    setStep(0);

    try {
      const animation = await generateHtmlAnimation({
        prompt: prompt.trim(),
        category,
        aspectRatio: ratio,
        durationSeconds: duration,
        loop,
        requestKey,
      });
      setSelectedId(animation.id);
      setReplayKey((value) => value + 1);
      await studio.refetch();
      toast(`已生成「${animation.title}」· 消耗 1 次额度`, "ok");
    } catch (error) {
      // The browser operation can time out while the server is still generating.
      // The database row is created before model generation starts, so recover it
      // by request key and let the query polling effect above resolve the result.
      const refreshed = await studio.refetch().catch(() => undefined);
      const recovering = refreshed?.data?.animations.find(
        (item) =>
          item.requestKey === requestKey &&
          (item.status === "PENDING" || item.status === "SUCCEEDED"),
      );

      if (recovering) {
        setPendingRequestKey(requestKey);
        waitingForServerCompletion = true;
        toast("生成仍在后台处理，完成后将自动更新预览", "info");
        return;
      }

      const status =
        error && typeof error === "object" && "statusCode" in error
          ? error.statusCode
          : undefined;
      toast(
        status === 402
          ? "今日额度已用完，可升级团队版"
          : error instanceof Error
            ? error.message
            : "生成失败",
        "err",
      );
    } finally {
      if (!waitingForServerCompletion) {
        setLoading(false);
        setStep(0);
      }
    }
  }

  async function removeAnimation(animation: HtmlAnimationDTO) {
    try {
      await deleteHtmlAnimation({ animationId: animation.id });
      if (selectedId === animation.id) setSelectedId(null);
      setDeleteTarget(null);
      await studio.refetch();
      toast(`已删除「${animation.title}」及其导出记录`, "ok");
    } catch (error) {
      toast(error instanceof Error ? error.message : "删除失败", "err");
    }
  }

  async function submitExport() {
    if (!exportTarget) return;
    setSubmitting(true);
    try {
      await createAnimationExport({
        animationId: exportTarget.id,
        format,
        resolution,
        fps,
        loops,
      });
      setExportTarget(null);
      setView("queue");
      await studio.refetch();
      toast("已创建导出任务 · 已加入方案 C 后台队列", "ok");
    } catch (error) {
      toast(error instanceof Error ? error.message : "导出任务创建失败", "err");
    } finally {
      setSubmitting(false);
    }
  }

  async function cancel(item: AnimationExportDTO) {
    try {
      await cancelAnimationExport({ exportId: item.id });
      await studio.refetch();
    } catch (error) {
      toast(error instanceof Error ? error.message : "取消失败", "err");
    }
  }

  async function retry(item: AnimationExportDTO) {
    try {
      await retryAnimationExport({ exportId: item.id });
      await studio.refetch();
    } catch (error) {
      toast(error instanceof Error ? error.message : "重试失败", "err");
    }
  }

  async function downloadVideo(item: AnimationExportDTO) {
    try {
      const download = await getAnimationExportDownloadUrl({
        exportId: item.id,
      });
      const anchor = document.createElement("a");
      anchor.href = download.url;
      anchor.download =
        download.filename ??
        `animation-${item.id}.${item.format.toLowerCase()}`;
      anchor.click();
    } catch (error) {
      toast(error instanceof Error ? error.message : "下载失败", "err");
    }
  }

  const quotaRemaining = quota(studio.data);
  const genState = loading ? "loading" : selected ? "done" : "idle";
  return (
    <>
      <IconSprite />
      <div id="app">
        <header className="topbar">
          <div className="brand">
            <span className="logo">
              <Icon name="logo" />
            </span>
            <div className="bn">
              <b>AI HTML 动画工作室</b>
              <span>营销意图 → 自包含 HTML 动画 → MP4 / WebM</span>
            </div>
            <span className="ws-chip">演示空间 · 营销创意组</span>
          </div>
          <div className="tb-right">
            <button
              className="tb-btn"
              aria-pressed={annot}
              onClick={() => setAnnot(!annot)}
              title="标注模式：显示信息架构与跳转说明"
            >
              <Icon name="tag" className="ic ic-s" />
              <span className="txt">标注</span>
            </button>
            <div className="tb-sep" />
            <button
              className="tb-btn"
              aria-expanded={showDemoMenu}
              onClick={() => setShowDemoMenu(!showDemoMenu)}
              title="评审辅助：切换关键状态"
            >
              <Icon name="sliders" className="ic ic-s" />
              <span className="txt">演示状态</span>
              <Icon
                name="chev"
                className="ic ic-s"
                style={{ width: 11, height: 11 }}
              />
            </button>
            <button
              className={cx(
                "quota-pill",
                quotaRemaining > 0 && quotaRemaining <= 3 && "q-low",
                quotaRemaining === 0 && "q-zero",
              )}
              title="今日剩余生成额度"
              onClick={() =>
                toast(
                  mode === "demo"
                    ? "原型评审：额度变化仅为交互演示"
                    : "订阅用户每日额度将在 0 点重置",
                  "info",
                )
              }
            >
              <Icon name="bolt" className="ic ic-s" />
              <b>{quotaRemaining}</b>
              <span className="mono">/ {DAILY_SUBSCRIBED_ATTEMPT_LIMIT}</span>
            </button>
            <button className="avatar" onClick={() => logout()}>
              {userInitial(studio.data)}
            </button>
          </div>
        </header>
        <div id="body-row">
          <aside className="sidebar">
            <span className="anno">1</span>
            <nav>
              {(["studio", "assets", "queue"] as const).map((key) => (
                <button
                  key={key}
                  className={cx("nav-it", view === key && "is-on")}
                  onClick={() => setView(key)}
                >
                  <Icon
                    name={
                      key === "studio"
                        ? "spark"
                        : key === "assets"
                          ? "grid"
                          : "film"
                    }
                  />
                  <span>
                    {key === "studio"
                      ? "工作台"
                      : key === "assets"
                        ? "资产库"
                        : "导出队列"}
                  </span>
                  {key === "queue" && activeCount ? (
                    <span className="nav-badge">{activeCount}</span>
                  ) : null}
                </button>
              ))}
            </nav>
            <div className="sb-foot">
              <div className="proto-chip">
                <Icon name="info" />
                {mode === "demo"
                  ? "高保真原型 v0.9 · 评审用"
                  : "生产模式 · 方案 C"}
              </div>
              <p>
                {mode === "demo"
                  ? "生成 / 导出 / 额度均为交互演示，未接入真实模型与渲染服务；数据为示例内容。"
                  : "生成、额度、后台渲染与本地/S3产物下载均已接入真实服务。"}
              </p>
            </div>
          </aside>
          <main className="main">
            {view === "studio" && (
              <section className="view is-on" id="view-studio">
                <div className="studio">
                  <div className="pane pane-form">
                    <div className="pane-hd">
                      <h2>
                        生成配置<span className="anno">2</span>
                      </h2>
                      <span className="pane-sub">
                        意图 → 结构化 Prompt → 动画
                      </span>
                    </div>
                    <div className="field">
                      <label>
                        营销意图
                        <span className="fh">· 一句话描述目标与氛围</span>
                        <button
                          className="btn btn-sm"
                          aria-label="AI 优化"
                          style={{ marginLeft: "auto" }}
                          onClick={() => {
                            const optimized = buildOptimizedPrompt(
                              prompt,
                              category,
                            );
                            setOriginalPrompt(prompt);
                            setOptimizedPrompt(optimized);
                            setUseOptimized(true);
                            setPrompt(optimized);
                          }}
                        >
                          <Icon name="spark" className="ic ic-s" />
                          AI 优化
                        </button>
                      </label>
                      <textarea
                        value={prompt}
                        onChange={(event) => setPrompt(event.target.value)}
                        placeholder="例：为官网 Hero 生成品牌宣传动画，突出核心价值、产品画面与行动按钮"
                      />
                    </div>
                    {optimizedPrompt && (
                      <div className="opt-box">
                        <div className="opt-hd">
                          <span>
                            Prompt 优化对比<span className="anno">3</span>
                          </span>
                          <span className="opt-src">
                            <button
                              className={useOptimized ? "is-on" : ""}
                              onClick={() => {
                                setUseOptimized(true);
                                setPrompt(optimizedPrompt);
                              }}
                            >
                              使用优化后
                            </button>
                            <button
                              className={!useOptimized ? "is-on" : ""}
                              onClick={() => {
                                setUseOptimized(false);
                                setPrompt(originalPrompt);
                              }}
                            >
                              使用原始
                            </button>
                          </span>
                        </div>
                        <div className="opt-col orig">
                          <div className="tag">
                            <Icon name="clock" />
                            优化前
                          </div>
                          <p>{originalPrompt}</p>
                        </div>
                        <div className="opt-col">
                          <div className="tag">
                            <Icon name="spark" />
                            优化后 · 结构化 Motion Prompt
                          </div>
                          <p>{optimizedPrompt}</p>
                        </div>
                      </div>
                    )}
                    <div className="field">
                      <label>
                        用途<span className="fh">· 影响版式与文案模板</span>
                      </label>
                      <div className="sel-wrap">
                        <select
                          value={category}
                          onChange={(event) =>
                            setCategory(event.target.value as AnimationCategory)
                          }
                        >
                          {ANIMATION_CATEGORIES.map((item) => (
                            <option key={item} value={item}>
                              {CATEGORY_LABEL[item]}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="field">
                      <div className="frow">
                        <label>画布比例</label>
                        <span className="size-hint">
                          {canvas.width} × {canvas.height}
                        </span>
                      </div>
                      <div className="seg">
                        {ASPECT_RATIOS.map((item) => (
                          <button
                            key={item}
                            className={cx("seg-it", ratio === item && "is-on")}
                            onClick={() => setRatio(item)}
                          >
                            <span
                              className={`rg rg-${item.replace(":", "")}`}
                            />
                            {item}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="field">
                      <div className="frow">
                        <label>时长</label>
                      </div>
                      <div className="seg">
                        {GENERATION_DURATION_OPTIONS.map((item) => (
                          <button
                            key={item}
                            className={cx(
                              "seg-it",
                              duration === item && "is-on",
                            )}
                            onClick={() => setDuration(item)}
                          >
                            {item}s
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="field">
                      <div className="frow">
                        <label>无缝循环</label>
                        <button
                          className="switch"
                          role="switch"
                          aria-checked={loop}
                          onClick={() => setLoop(!loop)}
                        />
                      </div>
                      <div className="loophint">
                        适合信息流与官网场景反复播放，首尾帧自动对齐
                      </div>
                    </div>
                    <div className="form-foot">
                      <span className="anno">4</span>
                      <button
                        className="btn btn-pri btn-lg"
                        onClick={generate}
                        disabled={loading}
                      >
                        {loading ? (
                          <span className="spin" />
                        ) : (
                          <Icon name="spark" />
                        )}
                        {loading
                          ? "生成中…"
                          : selected
                            ? "重新生成"
                            : "生成动画"}
                      </button>
                      <div className="quota-note">
                        今日剩余 <b>{quotaRemaining}</b> /{" "}
                        {DAILY_SUBSCRIBED_ATTEMPT_LIMIT} 次 · 每日 0 点重置
                      </div>
                    </div>
                  </div>
                  <div className="pane pane-stage" data-gen={genState}>
                    <div className="stage-hd">
                      <h2>
                        沙箱预览<span className="anno">5</span>
                      </h2>
                      <div className="spec-chips">
                        <span className="chip">
                          {selected
                            ? `${selected.width}×${selected.height}`
                            : `${canvas.width}×${canvas.height}`}
                        </span>
                        <span className="chip">
                          {selected
                            ? `${selected.durationSeconds}s`
                            : `${duration}s`}
                        </span>
                        <span className="chip">
                          {(selected?.loop ?? loop) ? "循环" : "单次"}
                        </span>
                      </div>
                    </div>
                    <div className="stage-outer">
                      <div
                        className={`canvas-wrap ${
                          RATIO_CLASS[selected?.aspectRatio ?? ratio]
                        }`}
                      >
                        <div className="canvas">
                          {selected && (
                            <AnimationFrame
                              animation={selected}
                              replayKey={replayKey}
                            />
                          )}
                          <div className="ovl ovl-empty ovl-light">
                            <div className="glyph">
                              <Icon name="play" />
                            </div>
                            <h4>输入营销意图，生成第一条动画</h4>
                            <p>
                              固定画布 · 自包含单文件 ·
                              自动播放。生成后可在此重播、查看代码与下载 HTML。
                            </p>
                          </div>
                          <div className="ovl ovl-load ovl-light">
                            <div className="steps">
                              {STEPS.map((text, index) => (
                                <div
                                  key={text}
                                  className={cx(
                                    "step",
                                    index < step && "done",
                                    index === step && "now",
                                  )}
                                >
                                  <span className="st-ic">
                                    {index < step && <Icon name="check" />}
                                  </span>
                                  {text}
                                </div>
                              ))}
                            </div>
                            <div className="pbar">
                              <i style={{ width: `${(step / 5) * 100}%` }} />
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="stage-tools">
                      <span className="anno">6</span>
                      <button
                        className="btn"
                        disabled={!selected}
                        onClick={() => setReplayKey((value) => value + 1)}
                      >
                        <Icon name="replay" className="ic ic-s" />
                        重播
                      </button>
                      <button
                        className="btn"
                        disabled={!selected}
                        onClick={() => setCodeAsset(selected)}
                      >
                        <Icon name="code" className="ic ic-s" />
                        查看代码
                      </button>
                      <button
                        className="btn"
                        disabled={!selected}
                        onClick={() => selected && downloadHtml(selected)}
                      >
                        <Icon name="down" className="ic ic-s" />
                        下载 HTML
                      </button>
                      <div className="stage-meta">
                        {selected
                          ? `${selected.id.slice(0, 8)} · ${
                              selected.modelProvider
                            }`
                          : "尚未生成"}
                      </div>
                    </div>
                    <div className="result-sec">
                      <div className="result-hd">
                        <h3>
                          Motion Brief<span className="anno">7</span>
                        </h3>
                        <span className="mono">
                          {selected ? `ID ${selected.id.slice(0, 8)}` : ""}
                        </span>
                      </div>
                      {selected ? (
                        <div className="brief-grid">
                          <Block
                            label="目标"
                            value={selected.motionBrief.goal}
                          />
                          <Block
                            label="受众"
                            value={selected.motionBrief.audience}
                          />
                          <Block
                            label="视觉隐喻"
                            value={selected.motionBrief.visualMetaphor}
                          />
                          <Block
                            label="节奏"
                            value={selected.motionBrief.sceneTimeline.join(
                              " / ",
                            )}
                          />
                        </div>
                      ) : (
                        <div className="brief-ph">
                          <Icon name="info" />
                          <span>
                            生成后将展示 AI
                            的结构化创意说明：目标、受众、节奏拍点、色板与文案槽位，可与预览逐项对照。示例：
                            <b>
                              0s 弹性入场 → 1.5s 价格跳变 → 4s CTA 脉冲 →
                              无缝回环
                            </b>
                            。
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            )}
            {view === "assets" &&
              (assetDetail ? (
                <section className="view is-on">
                  <div className="vw-pad">
                    <div className="adetail">
                      <div className="crumb">
                        <button className="link-btn" onClick={closeAssetDetail}>
                          <Icon name="back" className="ic ic-s" />
                          资产库
                        </button>
                        <span>/</span>
                        <b>{assetDetail.title}</b>
                      </div>
                      <div className="vw-hd">
                        <div>
                          <h2>{assetDetail.title}</h2>
                          <div className="sub">
                            {assetDetail.originalPrompt} ·{" "}
                            {CATEGORY_LABEL[assetDetail.category]} ·{" "}
                            {date(assetDetail.createdAt)}创建
                          </div>
                        </div>
                        <div className="dt-actions">
                          <button
                            className="btn btn-pri"
                            onClick={() => downloadHtml(assetDetail)}
                          >
                            <Icon name="down" className="ic ic-s" />
                            下载 HTML
                          </button>
                          <button
                            className="btn"
                            onClick={() => setExportTarget(assetDetail)}
                          >
                            <Icon name="film" className="ic ic-s" />
                            发起导出
                          </button>
                          <span className="tb-sep" />
                          <button
                            className="ibtn"
                            onClick={() => setReplayKey((v) => v + 1)}
                          >
                            <Icon name="replay" />
                          </button>
                          <button
                            className="ibtn"
                            onClick={() => setCodeAsset(assetDetail)}
                          >
                            <Icon name="code" />
                          </button>
                          <button
                            className="ibtn"
                            onClick={() => setDeleteTarget(assetDetail)}
                          >
                            <Icon name="trash" />
                          </button>
                        </div>
                      </div>
                      <div className="dt-grid">
                        <div className="dt-stage">
                          <div
                            className={`canvas-wrap ${
                              RATIO_CLASS[assetDetail.aspectRatio]
                            }`}
                          >
                            <div className="canvas">
                              <AnimationFrame
                                animation={assetDetail}
                                replayKey={replayKey}
                              />
                            </div>
                          </div>
                        </div>
                        <div className="dt-side">
                          <div className="card">
                            <h3>资产信息</h3>
                            <div className="kv">
                              <Block
                                label="画布"
                                value={`${assetDetail.width} × ${assetDetail.height}`}
                              />
                              <Block
                                label="时长"
                                value={`${assetDetail.durationSeconds}s`}
                              />
                              <Block
                                label="播放"
                                value={assetDetail.loop ? "无缝循环" : "单次"}
                              />
                              <Block
                                label="模型"
                                value={assetDetail.modelName}
                              />
                            </div>
                          </div>
                          <div className="card">
                            <h3>Motion Brief 摘要</h3>
                            <div className="kv">
                              <Block
                                label="目标"
                                value={assetDetail.motionBrief.goal}
                              />
                              <Block
                                label="受众"
                                value={assetDetail.motionBrief.audience}
                              />
                              <Block label="校验" value="自包含 · 已通过" />
                            </div>
                          </div>
                          <div className="card">
                            <h3>导出记录</h3>
                            {exports
                              .filter(
                                (item) => item.animationId === assetDetail.id,
                              )
                              .map((item) => (
                                <div className="hrow" key={item.id}>
                                  <span className="mono">
                                    {item.id.slice(0, 8)}
                                  </span>
                                  <span>
                                    {item.format} · {item.width}×{item.height}
                                  </span>
                                  <span
                                    className={`badge ${exportBadgeClass(
                                      item.status,
                                    )}`}
                                  >
                                    <span className="dot" />
                                    {status(item.status)}
                                  </span>
                                  <span className="grow" />
                                  {item.status === "SUCCEEDED" ? (
                                    <button
                                      className="link-btn"
                                      onClick={() => downloadVideo(item)}
                                    >
                                      下载
                                    </button>
                                  ) : item.status === "FAILED" ? (
                                    <button
                                      className="link-btn"
                                      onClick={() => retry(item)}
                                    >
                                      重试
                                    </button>
                                  ) : null}
                                </div>
                              ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              ) : (
                <section className="view is-on" id="view-assets">
                  <div className="vw-pad">
                    <div className="vw-hd">
                      <div>
                        <h2>
                          资产库<span className="anno">8</span>
                        </h2>
                        <div className="sub">
                          {visibleAnimations.length === animations.length
                            ? `${animations.length} 个资产`
                            : `匹配 ${visibleAnimations.length} / 共 ${animations.length} 个资产`}
                          · 点击行进入详情
                        </div>
                      </div>
                      <div className="vw-tools">
                        <div className="ftabs">
                          <button
                            className={cx("ftab", filter === "all" && "is-on")}
                            onClick={() => setFilter("all")}
                          >
                            全部
                          </button>
                          {ANIMATION_CATEGORIES.map((item) => (
                            <button
                              key={item}
                              className={cx("ftab", filter === item && "is-on")}
                              onClick={() => setFilter(item)}
                            >
                              {CATEGORY_LABEL[item]}
                            </button>
                          ))}
                        </div>
                        <div className="search">
                          <Icon name="search" />
                          <input
                            className="tin"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder="搜索标题或意图"
                          />
                        </div>
                        <div className="sel-wrap">
                          <select
                            value={sort}
                            onChange={(event) =>
                              setSort(event.target.value as "recent" | "old")
                            }
                          >
                            <option value="recent">最近创建</option>
                            <option value="old">最早创建</option>
                          </select>
                        </div>
                        <div className="aview-tg">
                          <button
                            className={assetView === "list" ? "is-on" : ""}
                            onClick={() => setAssetView("list")}
                          >
                            <Icon name="list" className="ic ic-s" />
                          </button>
                          <button
                            className={assetView === "grid" ? "is-on" : ""}
                            onClick={() => setAssetView("grid")}
                          >
                            <Icon name="grid" className="ic ic-s" />
                          </button>
                        </div>
                      </div>
                    </div>
                    {assetView === "grid" ? (
                      <div className="agrid">
                        {visibleAnimations.map((item) => (
                          <article
                            className="agcard"
                            key={item.id}
                            onClick={() => openAssetDetail(item)}
                          >
                            <div className="agthumb">
                              <AnimationThumb animation={item} />
                              <span
                                className={`badge agstat ${assetStatusClass(
                                  item,
                                  exports,
                                )}`}
                              >
                                <span className="dot" />
                                {assetStatus(item, exports)}
                              </span>
                            </div>
                            <div className="agbody">
                              <h4>{item.title}</h4>
                              <div className="agmeta">
                                {item.width}×{item.height} ·{" "}
                                {item.durationSeconds}s
                              </div>
                            </div>
                          </article>
                        ))}
                      </div>
                    ) : (
                      <div className="alist">
                        <div className="alist-hd">
                          <span />
                          <span>资产</span>
                          <span>规格</span>
                          <span>时长</span>
                          <span>状态</span>
                          <span>创建时间</span>
                          <span />
                        </div>
                        {visibleAnimations.map((item) => (
                          <article
                            className="arow"
                            key={item.id}
                            onClick={() => openAssetDetail(item)}
                          >
                            <div className="athumb">
                              <AnimationThumb animation={item} />
                            </div>
                            <div className="ainfo">
                              <h4>{item.title}</h4>
                              <p>{item.originalPrompt}</p>
                            </div>
                            <div className="ameta">
                              <b>
                                {item.width}×{item.height}
                              </b>
                              <span>{CATEGORY_LABEL[item.category]}</span>
                            </div>
                            <div className="ameta">
                              <b>{item.durationSeconds}s</b>
                              <span>{item.loop ? "循环" : "单次"}</span>
                            </div>
                            <div>
                              <span
                                className={`badge ${assetStatusClass(
                                  item,
                                  exports,
                                )}`}
                              >
                                <span className="dot" />
                                {assetStatus(item, exports)}
                              </span>
                            </div>
                            <div className="atime">{date(item.createdAt)}</div>
                            <div className="aops">
                              <button
                                onClick={(event) => {
                                  event.stopPropagation();
                                  downloadHtml(item);
                                }}
                              >
                                <Icon name="down" />
                              </button>
                              <button
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setExportTarget(item);
                                }}
                              >
                                <Icon name="film" />
                              </button>
                              <span className="go">
                                <Icon name="right" />
                              </span>
                            </div>
                          </article>
                        ))}
                      </div>
                    )}
                  </div>
                </section>
              ))}
            {view === "queue" && (
              <section className="view is-on" id="view-queue">
                <div className="vw-pad" style={{ maxWidth: 1120 }}>
                  <div className="vw-hd">
                    <div>
                      <h2>导出队列</h2>
                      <div className="sub">
                        方案 C · 后台异步渲染，关闭页面不影响任务 ·{" "}
                        <button
                          className="link-btn"
                          onClick={() => setShowQueueHow(!showQueueHow)}
                        >
                          工作原理
                        </button>
                      </div>
                    </div>
                    <div className="vw-tools">
                      <div className="ftabs">
                        {(["all", "active", "done", "fail"] as const).map(
                          (item) => (
                            <button
                              key={item}
                              className={cx(
                                "ftab",
                                queueFilter === item && "is-on",
                              )}
                              onClick={() => setQueueFilter(item)}
                            >
                              {label(item)}
                              <span className="cnt">{queueCounts[item]}</span>
                            </button>
                          ),
                        )}
                      </div>
                      <button
                        className="btn btn-sm"
                        disabled={queueCounts.done + queueCounts.fail === 0}
                        onClick={clearFinishedExports}
                      >
                        × 清除已结束
                      </button>
                    </div>
                  </div>
                  {showQueueHow && (
                    <div className="how-it-works">
                      <b>方案 C 工作原理</b>
                      <p>
                        导出请求先进入 PgBoss 队列；Worker 在独立进程中用
                        Chromium 逐帧渲染，再交给 FFmpeg 编码。任务状态每 2
                        秒回写数据库，页面关闭后仍继续执行，完成后可从本地或 S3
                        下载产物。
                      </p>
                    </div>
                  )}
                  <div className="qstats">
                    {(
                      [
                        "QUEUED",
                        "RENDERING",
                        "ENCODING",
                        "SUCCEEDED",
                        "FAILED",
                      ] as const
                    ).map((item) => (
                      <div
                        className={`qstat ${queueStatClass(item)}`}
                        key={item}
                      >
                        <div className="k">
                          {status(item)}
                          <span>{item}</span>
                        </div>
                        <div className="n">
                          {
                            queueExports.filter(
                              (entry) => entry.status === item,
                            ).length
                          }
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="tlist">
                    {visibleExports.map((item) => {
                      const animation = animations.find(
                        (entry) => entry.id === item.animationId,
                      );
                      const open = openExportId === item.id;
                      return (
                        <article
                          className={cx(
                            "trow",
                            item.status === "FAILED" && "fail",
                            open && "open",
                          )}
                          key={item.id}
                        >
                          <div
                            className="trow-hd"
                            role="button"
                            tabIndex={0}
                            aria-expanded={open}
                            onClick={() =>
                              setOpenExportId(open ? null : item.id)
                            }
                          >
                            <div className="tthumb">
                              {animation && (
                                <AnimationThumb animation={animation} />
                              )}
                            </div>
                            <div className="tinfo">
                              <div className="t-title">
                                <b>{animation?.title ?? "已移除的资产"}</b>
                                <span className="tid mono">
                                  {exportReference(item.id)}
                                </span>
                              </div>
                              <div className="t-spec">
                                <span className="chip">{item.format}</span>
                                <span className="chip">
                                  {item.width}×{item.height}
                                </span>
                                <span className="chip">{item.fps}fps</span>
                                <span className="chip">×{item.loops}</span>
                              </div>
                              {item.errorMessage && (
                                <div className="t-err">
                                  <Icon name="alert" />
                                  <span>
                                    <b>{exportErrorCode(item.errorMessage)}</b>
                                    {friendlyExportError(item.errorMessage)}
                                  </span>
                                </div>
                              )}
                            </div>
                            <div className="tprog">
                              <div className="row1">
                                <span
                                  className={`badge ${exportBadgeClass(
                                    item.status,
                                  )}`}
                                >
                                  <span className="dot" />
                                  {status(item.status)}
                                </span>
                                <span className="ppct">
                                  {item.status === "QUEUED"
                                    ? "—"
                                    : `${item.progress}%`}
                                </span>
                              </div>
                              <div
                                className={`pbar ${progressClass(item.status)}`}
                              >
                                <i style={{ width: `${item.progress}%` }} />
                              </div>
                              <span className="pstage">{stage(item)}</span>
                            </div>
                            <div className="ttime">
                              <b>{elapsed(item)}</b>
                              <span>{elapsedNote(item)}</span>
                            </div>
                            <div className="tops">
                              {ACTIVE.includes(item.status) && (
                                <button
                                  className="btn btn-sm"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    cancel(item);
                                  }}
                                >
                                  取消
                                </button>
                              )}
                              {item.status === "SUCCEEDED" && (
                                <button
                                  className="btn btn-sm"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    downloadVideo(item);
                                  }}
                                >
                                  <Icon name="down" className="ic ic-s" />
                                  下载
                                </button>
                              )}
                              {["FAILED", "CANCELED"].includes(item.status) && (
                                <button
                                  className="btn btn-sm"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    retry(item);
                                  }}
                                >
                                  <Icon name="replay" className="ic ic-s" />
                                  重试
                                </button>
                              )}
                              <button
                                className="ibtn"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  openAssetDetailById(item.animationId);
                                }}
                              >
                                <Icon name="right" />
                              </button>
                              <span className="chev-tr">
                                <Icon name="chev" className="ic ic-s" />
                              </span>
                            </div>
                          </div>
                          {open && (
                            <div className="texp">
                              <div>
                                <div className="tl-hd">阶段时间线</div>
                                <div className="tl">
                                  <Timeline
                                    className="done"
                                    name="已创建"
                                    meta={date(item.createdAt)}
                                    desc="进入 PgBoss 队列"
                                  />
                                  <Timeline
                                    className={
                                      item.status === "RENDERING"
                                        ? "act"
                                        : "done"
                                    }
                                    name="渲染"
                                    meta={`${item.progress}%`}
                                    desc="Chromium 逐帧录制"
                                  />
                                  <Timeline
                                    className={
                                      item.status === "ENCODING"
                                        ? "act"
                                        : item.status === "SUCCEEDED"
                                          ? "done"
                                          : ""
                                    }
                                    name="编码"
                                    meta={item.format}
                                    desc="FFmpeg 转码"
                                  />
                                  <Timeline
                                    className={
                                      item.status === "SUCCEEDED" ? "done" : ""
                                    }
                                    name="产物就绪"
                                    meta={bytes(item.fileSizeBytes)}
                                    desc="可下载"
                                  />
                                </div>
                              </div>
                              <div className="qd-side">
                                <h5>渲染详情</h5>
                                <KV
                                  className="qd-kv"
                                  label="渲染节点"
                                  value="node-local · Chromium"
                                />
                                <KV
                                  className="qd-kv"
                                  label="源资产"
                                  value={animation?.title ?? "—"}
                                />
                                <KV
                                  className="qd-kv"
                                  label="循环次数"
                                  value={`×${item.loops}`}
                                />
                                <KV
                                  className="qd-kv"
                                  label="文件大小"
                                  value={bytes(item.fileSizeBytes)}
                                />
                              </div>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </div>
              </section>
            )}
          </main>
        </div>
      </div>
      <nav className="tabbar">
        <div className="tbs">
          {(["studio", "assets", "queue"] as const).map((key) => (
            <button
              key={key}
              className={cx("tab", view === key && "is-on")}
              onClick={() => setView(key)}
            >
              <Icon
                name={
                  key === "studio"
                    ? "spark"
                    : key === "assets"
                      ? "grid"
                      : "film"
                }
              />
              {key === "studio"
                ? "工作台"
                : key === "assets"
                  ? "资产库"
                  : "队列"}
            </button>
          ))}
        </div>
      </nav>
      {annot && (
        <div className="anno-legend">
          <Icon name="tag" className="ic ic-s" />
          标注模式已开启 · 数字标记 = 信息架构与跳转说明
        </div>
      )}
      {showDemoMenu && (
        <div id="pop" style={{ top: 62, right: 18 }}>
          <h4>
            <span className="pop-num">14</span>演示状态 · 评审辅助
          </h4>
          <p style={{ marginBottom: 4 }}>
            一键切换关键状态走查全部分支；「默认演示数据」恢复初始场景。
          </p>
          <div className="dm-sec">
            <span>运行模式</span>
            <button
              className={cx("dm-it", mode === "demo" && "is-on")}
              onClick={() => {
                setMode("demo");
                setShowDemoMenu(false);
              }}
            >
              <Icon name="check" />
              默认演示数据
            </button>
            <button
              className={cx("dm-it", mode === "production" && "is-on")}
              onClick={() => {
                setMode("production");
                setShowDemoMenu(false);
              }}
            >
              <Icon name="check" />
              生产状态（真实服务）
            </button>
          </div>
        </div>
      )}
      {codeAsset && (
        <CodeModal animation={codeAsset} onClose={() => setCodeAsset(null)} />
      )}
      {deleteTarget && (
        <Modal title="删除资产" onClose={() => setDeleteTarget(null)}>
          <p className="gate-note">
            将删除「{deleteTarget.title}」及其所有导出记录和本地视频文件。
          </p>
          <div className="m-ft">
            <button className="btn" onClick={() => setDeleteTarget(null)}>
              取消
            </button>
            <button
              className="btn btn-danger btn-pri"
              onClick={() => removeAnimation(deleteTarget)}
            >
              确认删除
            </button>
          </div>
        </Modal>
      )}
      {exportTarget && (
        <Modal
          title="发起导出 · 方案 C"
          subtitle="后台异步渲染 · 关闭页面不影响任务"
          onClose={() => setExportTarget(null)}
        >
          <div className="m-asset">
            <div className="tthumb">
              <AnimationThumb animation={exportTarget} />
            </div>
            <div>
              <b>{exportTarget.title}</b>
              <span>
                {exportTarget.width}×{exportTarget.height} ·{" "}
                {exportTarget.durationSeconds}s
              </span>
            </div>
          </div>
          <div className="field">
            <label>格式</label>
            <div className="opt-cards">
              {EXPORT_FORMATS.map((item) => (
                <button
                  key={item}
                  className={cx("oc", format === item && "is-on")}
                  onClick={() => setFormat(item)}
                >
                  <b>
                    <Icon name="film" className="ic ic-s" />
                    {item}
                  </b>
                  <span>
                    {item === "MP4"
                      ? "H.264 · 平台兼容性最佳"
                      : "VP8 · 体积更小"}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label>分辨率</label>
            <div className="seg">
              {EXPORT_RESOLUTIONS.map((item) => (
                <button
                  key={item}
                  className={cx("seg-it", resolution === item && "is-on")}
                  onClick={() => setResolution(item)}
                >
                  {RESOLUTION_LABEL[item]}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label>帧率</label>
            <div className="seg">
              {EXPORT_FPS_OPTIONS.map((item) => (
                <button
                  key={item}
                  className={cx("seg-it", fps === item && "is-on")}
                  onClick={() => setFps(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <div className="frow">
              <label>录制循环次数</label>
              <span className="size-hint">
                总时长 {exportTarget.durationSeconds * loops}s
              </span>
            </div>
            <div className="stepper">
              <button
                disabled={loops <= MIN_EXPORT_LOOPS}
                onClick={() => setLoops(loops - 1)}
              >
                <Icon name="minus" className="ic ic-s" />
              </button>
              <b>{loops}</b>
              <button
                disabled={loops >= MAX_EXPORT_LOOPS}
                onClick={() => setLoops(loops + 1)}
              >
                <Icon name="plus" className="ic ic-s" />
              </button>
            </div>
          </div>
          <div className="m-ft">
            <button className="btn" onClick={() => setExportTarget(null)}>
              取消
            </button>
            <button
              className="btn btn-pri"
              onClick={submitExport}
              disabled={submitting}
            >
              {submitting ? (
                <span className="spin" />
              ) : (
                <Icon name="plus" className="ic ic-s" />
              )}
              创建导出任务
            </button>
          </div>
        </Modal>
      )}
      <div id="toasts">
        {toasts.map((item) => (
          <div className={`toast ${item.kind}`} key={item.id}>
            <Icon
              name={
                item.kind === "ok"
                  ? "check"
                  : item.kind === "info"
                    ? "info"
                    : "alert"
              }
              className="ic ic-s"
            />
            <span>{item.text}</span>
            {item.action && (
              <button
                className="ta"
                onClick={() => {
                  item.action?.onClick();
                  setToasts((current) =>
                    current.filter((toast) => toast.id !== item.id),
                  );
                }}
              >
                {item.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

function Icon({
  name,
  className = "ic",
  style,
}: {
  name: string;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg className={className} style={style}>
      <use href={`#i-${name}`} />
    </svg>
  );
}

function AnimationFrame({
  animation,
  replayKey,
}: {
  animation: HtmlAnimationDTO;
  replayKey?: number;
}) {
  const html = buildSafeAnimationDocument(animation as GeneratedArtifact, {
    width: animation.width,
    height: animation.height,
    durationSeconds: animation.durationSeconds,
  });
  return (
    <iframe
      key={`${animation.id}-${replayKey ?? 0}`}
      className="scene-holder"
      title={`${animation.title} preview`}
      sandbox="allow-scripts"
      srcDoc={html}
    />
  );
}

function AnimationThumb({ animation }: { animation: HtmlAnimationDTO }) {
  return (
    <div
      className="canvas"
      style={{ aspectRatio: `${animation.width}/${animation.height}` }}
    >
      <AnimationFrame animation={animation} />
    </div>
  );
}

function CodeModal({
  animation,
  onClose,
}: {
  animation: HtmlAnimationDTO;
  onClose: () => void;
}) {
  const html = buildSafeAnimationDocument(animation as GeneratedArtifact, {
    width: animation.width,
    height: animation.height,
    durationSeconds: animation.durationSeconds,
  });
  return (
    <Modal
      title="动画源码 · 自包含单文件"
      subtitle={bytes(new TextEncoder().encode(html).length)}
      onClose={onClose}
      wide
    >
      <div className="code-head">
        <span className="chip">HTML5</span>
        <span className="chip">零依赖</span>
        <span className="chip">自动播放</span>
        <span className="chip">可离线</span>
        <span style={{ flex: 1 }} />
        <button
          className="btn btn-sm"
          onClick={() => navigator.clipboard.writeText(html)}
        >
          <Icon name="copy" className="ic ic-s" />
          复制
        </button>
        <button className="btn btn-sm" onClick={() => downloadHtml(animation)}>
          <Icon name="down" className="ic ic-s" />
          下载
        </button>
      </div>
      <div className="code-wrap">
        <pre>
          {html.split("\n").map((line, index) => (
            <div className="cl" key={index}>
              {line || " "}
            </div>
          ))}
        </pre>
      </div>
    </Modal>
  );
}

function Modal({
  title,
  subtitle,
  children,
  onClose,
  wide,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  return (
    <div id="modal-root">
      <div className="modal-back" onClick={onClose} />
      <div className={cx("modal", wide && "wide")} role="dialog" aria-modal>
        <div className="m-hd">
          <h3>{title}</h3>
          {subtitle && <span className="sub mono">{subtitle}</span>}
          <button className="ibtn" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        <div className="m-bd">{children}</div>
      </div>
    </div>
  );
}

function Block({ label, value }: { label: string; value: string }) {
  return (
    <div className="bk">
      <div className="k">{label}</div>
      <div className="v">{value}</div>
    </div>
  );
}
function KV({
  className,
  label,
  value,
}: {
  className?: string;
  label: string;
  value: string;
}) {
  return (
    <div className={className ?? ""}>
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}
function Timeline({
  className,
  name,
  meta,
  desc,
}: {
  className: string;
  name: string;
  meta: string;
  desc: string;
}) {
  return (
    <div className={`tl-it ${className}`}>
      <span className="tl-dot" />
      <div className="tl-b">
        <b>
          {name}
          <span className="mono">{meta}</span>
        </b>
        <span>{desc}</span>
      </div>
    </div>
  );
}
function buildOptimizedPrompt(rawPrompt: string, category: AnimationCategory) {
  return `「${
    CATEGORY_LABEL[category]
  }」主视觉：围绕“${rawPrompt.trim()}”构建固定画布动态叙事；主文案弹性入场，核心卖点逐层强化，价格/价值锚点在节奏点放大跳变，结尾 CTA 脉冲放大并无缝循环。`;
}
function exportReference(id: string) {
  return `T-${id.slice(-4).toUpperCase()}`;
}
function userInitial(data: AnimationStudioData | undefined) {
  const identifier = data?.user.username ?? data?.user.email;
  if (!identifier) return "A";
  return Array.from(identifier.trim().split("@")[0])[0]?.toUpperCase() ?? "A";
}
function quota(
  data:
    | {
        user: {
          credits: number;
          isSubscribed: boolean;
          dailyAttemptsRemaining: number;
        };
      }
    | undefined,
) {
  return data?.user.isSubscribed
    ? data.user.dailyAttemptsRemaining
    : (data?.user.credits ?? 0);
}
function assetStatus(
  animation: HtmlAnimationDTO,
  exports: AnimationExportDTO[],
) {
  if (
    exports.some(
      (item) =>
        item.animationId === animation.id && ACTIVE.includes(item.status),
    )
  )
    return "导出中";
  return exports.some(
    (item) => item.animationId === animation.id && item.status === "SUCCEEDED",
  )
    ? "已导出"
    : "已生成";
}
function assetStatusClass(
  animation: HtmlAnimationDTO,
  exports: AnimationExportDTO[],
) {
  const state = assetStatus(animation, exports);
  if (state === "导出中") return "b-render";
  if (state === "已导出") return "b-ok";
  return "b-queued";
}

function queueStatClass(value: AnimationExportDTO["status"]) {
  if (value === "RENDERING") return "s-ren";
  if (value === "ENCODING") return "s-enc";
  if (value === "SUCCEEDED") return "s-ok";
  if (value === "FAILED") return "s-fail";
  return "s-q";
}

function exportBadgeClass(value: AnimationExportDTO["status"]) {
  if (value === "SUCCEEDED") return "b-ok";
  if (value === "FAILED") return "b-fail";
  if (value === "CANCELING" || value === "CANCELED") return "b-cancel";
  if (value === "ENCODING") return "b-enc";
  if (ACTIVE.includes(value)) return "b-render";
  return "b-queued";
}

function progressClass(value: AnimationExportDTO["status"]) {
  if (value === "SUCCEEDED") return "ok";
  if (value === "FAILED") return "fail";
  if (value === "ENCODING") return "enc";
  return "";
}

function exportErrorCode(message: string) {
  if (/TLS|ECONNRESET|fetch failed|network/i.test(message))
    return "EXPORT_NETWORK_ERROR";
  if (/x-amz-decoded-content-length|S3|upload/i.test(message))
    return "ARTIFACT_UPLOAD_FAILED";
  if (/timeout/i.test(message)) return "ENCODEING_STAGE_TIMEOUT";
  return "EXPORT_FAILED";
}

function friendlyExportError(message: string) {
  if (/TLS|ECONNRESET|fetch failed|network/i.test(message))
    return "导出服务网络连接中断，产物未上传。请稍后重试；若持续失败请检查网络。";
  if (/x-amz-decoded-content-length/i.test(message))
    return "产物上传参数缺失，文件可能未正确生成。建议重新导出。";
  if (/S3|upload/i.test(message))
    return "产物上传对象存储失败。请重试；若持续失败请检查存储配置。";
  if (/timeout/i.test(message))
    return "导出阶段超时。建议减少循环次数或缩短时长后重试。";
  return "导出失败。请重试；若持续失败可查看任务详情中的技术信息。";
}

function elapsed(item: AnimationExportDTO) {
  const end = item.completedAt?.getTime() ?? Date.now();
  const start = item.startedAt?.getTime() ?? item.createdAt.getTime();
  const seconds = Math.max(0, Math.round((end - start) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function elapsedNote(item: AnimationExportDTO) {
  if (item.status === "SUCCEEDED") return "总耗时 · 已完成";
  if (item.status === "FAILED") return "总耗时 · 后失败";
  if (item.status === "CANCELED") return "总耗时 · 已取消";
  if (item.progress <= 0) return "进行中 · 正在估算剩余时间";
  const elapsedMs =
    (Date.now() - (item.startedAt?.getTime() ?? item.createdAt.getTime())) *
    ((100 - item.progress) / item.progress);
  const seconds = Math.max(1, Math.round(elapsedMs / 1000));
  return `进行中 · ≈ ${Math.floor(seconds / 60)}:${String(
    seconds % 60,
  ).padStart(2, "0")} 剩余`;
}
function label(filter: string) {
  return filter === "all"
    ? "全部"
    : filter === "active"
      ? "进行中"
      : filter === "done"
        ? "已结束"
        : "失败";
}
function status(value: AnimationExportDTO["status"]) {
  return {
    QUEUED: "排队中",
    RENDERING: "渲染中",
    ENCODING: "编码中",
    CANCELING: "取消中",
    SUCCEEDED: "已完成",
    FAILED: "失败",
    CANCELED: "已取消",
  }[value];
}
function stage(item: AnimationExportDTO) {
  return item.status === "QUEUED"
    ? "排队等待"
    : item.status === "RENDERING"
      ? "逐帧录制"
      : item.status === "ENCODING"
        ? "转码压缩"
        : item.status === "SUCCEEDED"
          ? "完成"
          : "结束";
}
function date(value: Date) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(value);
}
function bytes(value: number | null) {
  if (value == null) return "—";
  return value >= 1048576
    ? `${(value / 1048576).toFixed(1)} MB`
    : `${(value / 1024).toFixed(1)} KB`;
}
function animationFilename(animation: HtmlAnimationDTO) {
  return (
    animation.title
      .replaceAll(/[\\/:*?"<>|\s]+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "") || "animation"
  );
}
function downloadHtml(animation: HtmlAnimationDTO) {
  const html = buildSafeAnimationDocument(animation as GeneratedArtifact, {
    width: animation.width,
    height: animation.height,
    durationSeconds: animation.durationSeconds,
  });
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${animationFilename(animation)}-${animation.id.slice(
    0,
    8,
  )}.html`;
  anchor.click();
  URL.revokeObjectURL(url);
}
