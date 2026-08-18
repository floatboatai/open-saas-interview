import { useState, useRef } from 'react';
import { useQuery, useAction } from 'wasp/client/operations';
import { Link, routes } from 'wasp/client/router';
import {
  optimizePrompt,
  getPromptOptimizations,
  deletePromptOptimization,
  generateHtmlAnimation,
  getHtmlAnimations,
  deleteHtmlAnimation,
  createVideoConversionTask,
  getVideoTasks,
  cancelVideoTask,
} from 'wasp/client/operations';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../client/components/ui/card';
import { Button } from '../../client/components/ui/button';
import { Textarea } from '../../client/components/ui/textarea';
import { Input } from '../../client/components/ui/input';
import { Badge } from '../../client/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../client/components/ui/select';
import { Alert, AlertDescription } from '../../client/components/ui/alert';
import { toast } from '../../client/components/ui/use-toast';
import {
  Check,
  ChevronRight,
  Copy,
  RotateCcw,
  Loader2,
  Sparkles,
  Play,
  Video,
  Download,
  Trash2,
  TrendingUp,
  AlertCircle,
  Clock,
  CheckCircle,
  XCircle,
  Zap,
  ArrowRight,
} from 'lucide-react';

// ============================================================================
// Types
// ============================================================================

type PipelineStep = 1 | 2 | 3;

interface PipelineAnimation {
  id: string;
  title: string;
  prompt: string;
  htmlCode: string;
  status: string;
  createdAt: Date;
}

interface PipelineOptimization {
  id: string;
  originalPrompt: string;
  optimizedPrompt: string;
  scoreBefore: number;
  scoreAfter: number;
  suggestions: unknown;
  iterations: number;
  createdAt: Date;
}

interface PipelineVideoTask {
  id: string;
  status: string;
  videoUrl: string | null;
  videoFormat: string;
  resolution: string;
  fps: number;
  duration: number;
  errorMessage: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  animation?: { title: string };
}

// ============================================================================
// Utility
// ============================================================================

async function copyToClipboard(text: string): Promise<void> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      // Fallback for non-secure contexts (HTTP)
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.left = '-9999px';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    toast({ title: '已复制到剪贴板' });
  } catch {
    toast({
      title: '复制失败',
      variant: 'destructive',
    });
  }
}

// ============================================================================
// Step Indicator
// ============================================================================

const STEPS: { label: string; icon: React.ReactNode }[] = [
  { label: '优化提示词', icon: <Sparkles className="h-4 w-4" /> },
  { label: '生成动画', icon: <Play className="h-4 w-4" /> },
  { label: '转换视频', icon: <Video className="h-4 w-4" /> },
];

function StepIndicator({ current }: { current: PipelineStep }) {
  return (
    <div className="flex items-center justify-center mb-8">
      {STEPS.map((step, index) => {
        const stepNum = (index + 1) as PipelineStep;
        const isActive = stepNum === current;
        const isCompleted = stepNum < current;
        return (
          <div key={stepNum} className="flex items-center">
            {index > 0 && (
              <div
                className={`w-16 sm:w-24 h-0.5 mx-2 ${
                  isCompleted ? 'bg-primary' : 'bg-border'
                }`}
              />
            )}
            <div className="flex flex-col items-center gap-1.5">
              <div
                className={`
                  flex items-center justify-center w-10 h-10 rounded-full border-2 text-sm font-semibold transition-all duration-300
                  ${isCompleted
                    ? 'bg-primary border-primary text-primary-foreground'
                    : isActive
                      ? 'border-primary text-primary bg-primary/5 scale-110 shadow-lg shadow-primary/20'
                      : 'border-border text-muted-foreground bg-muted'
                  }
                `}
              >
                {isCompleted ? <Check className="h-5 w-5" /> : step.icon}
              </div>
              <span
                className={`text-xs font-medium text-center hidden sm:block ${
                  isActive ? 'text-primary' : 'text-muted-foreground'
                }`}
              >
                {step.label}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ============================================================================
// Step 1: Prompt Optimization
// ============================================================================

const PROMPT_EXAMPLES = [
  {
    title: 'UI 组件',
    prompt: 'Create a button with hover animation',
  },
  {
    title: '数据可视化',
    prompt: 'Show a bar chart comparing monthly sales',
  },
  {
    title: '页面布局',
    prompt: 'Build a responsive landing page with hero section',
  },
];

interface Step1Props {
  onComplete: (optimizedPrompt: string, originalPrompt: string) => void;
}

function Step1PromptOptimize({ onComplete }: Step1Props) {
  const [inputPrompt, setInputPrompt] = useState('');
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [result, setResult] = useState<{
    original: string;
    optimized: string;
    scoreBefore: number;
    scoreAfter: number;
    suggestions: string[];
    iterations: number;
  } | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  const optimizeAction = useAction(optimizePrompt);
  const deleteOptAction = useAction(deletePromptOptimization);
  const { data: history, refetch: refetchHistory } = useQuery(getPromptOptimizations);

  const handleOptimize = async () => {
    if (!inputPrompt.trim()) return;
    setIsOptimizing(true);
    setResult(null);
    try {
      const res = await optimizeAction({ prompt: inputPrompt });
      const r = res as {
        optimizedPrompt: string;
        scoreBefore: number;
        scoreAfter: number;
        suggestions: string[];
        iterations: number;
      };
      setResult({
        original: inputPrompt,
        optimized: r.optimizedPrompt,
        scoreBefore: r.scoreBefore,
        scoreAfter: r.scoreAfter,
        suggestions: r.suggestions,
        iterations: r.iterations,
      });
      toast({ title: '提示词优化成功！', description: `评分：${r.scoreBefore} → ${r.scoreAfter}` });
      refetchHistory();
      setTimeout(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '优化失败';
      toast({
        title: msg.includes('402') ? '积分不足' : '优化失败',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsOptimizing(false);
    }
  };

  const handleUseOptimized = () => {
    if (result) {
      onComplete(result.optimized, result.original);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteOptAction({ id });
      toast({ title: '已删除' });
      refetchHistory();
    } catch {
      toast({ title: '删除失败', variant: 'destructive' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Input */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Sparkles className="h-5 w-5 text-violet-500" />
            优化你的提示词
          </CardTitle>
          <CardDescription>
            输入提示词，AI 将自动优化并给出改进建议（消耗 1 积分）
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Textarea
            placeholder="在此输入你的提示词...（例如：'创建一个带悬停动画的按钮'）"
            value={inputPrompt}
            onChange={(e) => setInputPrompt(e.target.value)}
            className="min-h-[120px] mb-3"
            disabled={isOptimizing}
          />
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">
              {inputPrompt.length} 字符
              {inputPrompt.length > 10000 && (
                <span className="text-destructive ml-1">/ 最多 10,000 字符</span>
              )}
            </span>
            <Button
              onClick={handleOptimize}
              disabled={isOptimizing || !inputPrompt.trim() || inputPrompt.length > 10000}
              className="gap-2"
            >
              {isOptimizing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  优化中...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  优化提示词 (1 积分)
                </>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 模板示例 */}
      {!result && !isOptimizing && (
        <div>
          <p className="text-xs text-muted-foreground mb-2">快速示例：</p>
          <div className="flex flex-wrap gap-2">
            {PROMPT_EXAMPLES.map((ex) => (
              <Button
                key={ex.title}
                variant="outline"
                size="sm"
                className="text-xs"
                onClick={() => setInputPrompt(ex.prompt)}
              >
                {ex.title}
              </Button>
            ))}
          </div>
        </div>
      )}

      {/* Result */}
      {result && (
        <Card ref={resultRef} className="border-primary/20 bg-primary/5">
          <CardContent className="pt-6">
            <div className="flex items-center gap-3 mb-4">
              <Badge variant="outline" className="gap-1">
                <TrendingUp className="h-3 w-3" />
                评分：{result.scoreBefore} → {result.scoreAfter}
              </Badge>
              {result.scoreAfter - result.scoreBefore > 0 && (
                <Badge className="bg-green-600">
                  +{result.scoreAfter - result.scoreBefore}
                </Badge>
              )}
              <Badge variant="secondary">
                {result.iterations} 轮迭代
              </Badge>
            </div>

            {/* 原始 vs 优化后对比 */}
            <div className="grid md:grid-cols-2 gap-4 mb-4">
              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-1">原始提示词</p>
                <div className="bg-muted p-3 rounded-md text-sm whitespace-pre-wrap max-h-40 overflow-y-auto">
                  {result.original}
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold text-primary mb-1">优化后的提示词</p>
                <div className="bg-primary/5 border border-primary/20 p-3 rounded-md text-sm whitespace-pre-wrap max-h-40 overflow-y-auto">
                  {result.optimized}
                </div>
              </div>
            </div>

            {/* 改进建议 */}
            {result.suggestions.length > 0 && (
              <div className="mb-4">
                <p className="text-xs font-semibold text-muted-foreground mb-1">应用的改进：</p>
                <ul className="space-y-1">
                  {result.suggestions.map((s, i) => (
                    <li key={i} className="flex items-start gap-2 text-xs text-muted-foreground">
                      <span className="text-primary font-semibold shrink-0">{i + 1}.</span>
                      <span>{s}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Actions */}
            <div className="flex items-center gap-3">
              <Button
                onClick={handleUseOptimized}
                className="gap-2"
              >
                <ArrowRight className="h-4 w-4" />
                使用优化结果，生成动画 →
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => copyToClipboard(result.optimized)}
              >
                <Copy className="h-3.5 w-3.5 mr-1.5" />
                复制
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setResult(null);
                  setInputPrompt('');
                }}
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                重置
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 历史记录 */}
      {history && history.length > 0 && (
        <div>
          <p className="text-xs text-muted-foreground mb-2">最近的优化记录：</p>
          <div className="space-y-2">
            {(history as PipelineOptimization[]).slice(0, 3).map((opt) => (
              <div
                key={opt.id}
                className="flex items-center justify-between bg-muted/50 rounded-lg p-3 text-sm"
              >
                <div className="flex-1 min-w-0">
                  <p className="truncate font-medium">{opt.optimizedPrompt.slice(0, 80)}...</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {opt.scoreBefore} → {opt.scoreAfter} · {new Date(opt.createdAt).toLocaleDateString()}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="shrink-0 ml-2 text-destructive hover:text-destructive"
                  onClick={() => handleDelete(opt.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Step 2: Animation Generation
// ============================================================================

interface Step2Props {
  prefillPrompt?: string;
  onComplete: (animation: PipelineAnimation) => void;
  animations: PipelineAnimation[];
}

function Step2Generate({ prefillPrompt, onComplete, animations }: Step2Props) {
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState(prefillPrompt || '');
  const [isGenerating, setIsGenerating] = useState(false);
  const [result, setResult] = useState<PipelineAnimation | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);

  const generateAction = useAction(generateHtmlAnimation);
  const deleteAction = useAction(deleteHtmlAnimation);

  // Update prompt when prefill changes
  const prevPrefill = useRef(prefillPrompt);
  if (prefillPrompt && prefillPrompt !== prevPrefill.current) {
    prevPrefill.current = prefillPrompt;
    setPrompt(prefillPrompt);
  }

  const handleGenerate = async () => {
    if (!prompt.trim() || !title.trim()) return;
    setIsGenerating(true);
    try {
      const res = await generateAction({ prompt, title });
      const anim = res as PipelineAnimation;
      setResult(anim);
      setPreviewOpen(true);
      toast({ title: '动画生成成功！', description: title });
      setTimeout(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '生成失败';
      toast({
        title: msg.includes('402') ? '积分不足' : '生成失败',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Play className="h-5 w-5 text-pink-500" />
            生成动画
          </CardTitle>
          <CardDescription>
            {prefillPrompt
              ? '已自动填入优化后的提示词，可继续编辑（消耗 3 积分）'
              : '描述你想要的动画并给它命名（消耗 3 积分）'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium mb-1.5 block">标题</label>
              <Input
                placeholder="例如：弹跳小球、粒子效果、加载旋转器"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={200}
                disabled={isGenerating}
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">描述</label>
              <Textarea
                placeholder="详细描述你想要的动画效果..."
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="min-h-[120px]"
                disabled={isGenerating}
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">{prompt.length} 字符</span>
              <Button
                onClick={handleGenerate}
                disabled={isGenerating || !prompt.trim() || !title.trim() || prompt.length > 10000}
                className="gap-2"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    生成中...
                  </>
                ) : (
                  <>
                    <Zap className="h-4 w-4" />
                    生成动画 (3 积分)
                  </>
                )}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Generated Result with Live Preview */}
      {result && (
        <Card ref={resultRef} className="border-primary/20">
          <CardContent className="pt-6">
            <div className="flex items-start justify-between mb-4">
              <div>
                <Badge className="mb-2 gap-1"><CheckCircle className="h-3 w-3" /> 已生成</Badge>
                <h3 className="text-lg font-semibold">{result.title}</h3>
                <p className="text-sm text-muted-foreground mt-1 line-clamp-2">{result.prompt}</p>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPreviewOpen(!previewOpen)}
                  className="gap-1.5"
                >
                  <Play className="h-3.5 w-3.5" />
                  {previewOpen ? '关闭预览' : '预览'}
                </Button>
                <Button
                  size="sm"
                  onClick={() => onComplete(result)}
                  className="gap-1.5"
                >
                  <ArrowRight className="h-4 w-4" />
                  转换为视频 →
                </Button>
              </div>
            </div>
            {previewOpen && (
              <div className="border rounded-lg overflow-hidden">
                <iframe
                  srcDoc={result.htmlCode}
                  sandbox="allow-scripts"
                  className="w-full h-[400px] bg-white"
                  title={`Preview: ${result.title}`}
                />
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* 已有动画 */}
      {animations.length > 0 && !result && (
        <div>
          <p className="text-xs text-muted-foreground mb-2">你的动画：</p>
          <div className="space-y-2">
            {animations.map((anim) => (
              <div
                key={anim.id}
                className="flex items-center justify-between bg-muted/50 rounded-lg p-3 text-sm"
              >
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">{anim.title}</p>
                  <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{anim.prompt}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 ml-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onComplete(anim)}
                    className="text-xs"
                  >
                    转视频 →
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    onClick={async () => {
                      try {
                        await deleteAction({ id: anim.id });
                        toast({ title: 'Deleted' });
                      } catch {
                        toast({ title: 'Delete failed', variant: 'destructive' });
                      }
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Step 3: Video Conversion
// ============================================================================

interface Step3Props {
  selectedAnimation?: PipelineAnimation | null;
  allAnimations: PipelineAnimation[];
}

function Step3Convert({ selectedAnimation, allAnimations }: Step3Props) {
  const [format, setFormat] = useState<'mp4' | 'webm'>('mp4');
  const [resolution, setResolution] = useState<'720p' | '1080p'>('720p');
  const [fps, setFps] = useState(30);
  const [duration, setDuration] = useState(5);
  const [isConverting, setIsConverting] = useState(false);

  const createTaskAction = useAction(createVideoConversionTask);
  const cancelTaskAction = useAction(cancelVideoTask);
  const { data: tasks, refetch: refetchTasks } = useQuery(getVideoTasks);

  const targetAnimId = selectedAnimation?.id || '';

  const handleConvert = async () => {
    if (!targetAnimId) {
      toast({ title: '请选择动画', variant: 'destructive' });
      return;
    }
    setIsConverting(true);
    try {
      await createTaskAction({ animationId: targetAnimId, format, resolution, fps, duration });
      toast({ title: '转换已启动！', description: '视频正在生成中。' });
      refetchTasks();
    } catch (error) {
      const msg = error instanceof Error ? error.message : '启动失败';
      toast({
        title: msg.includes('402')
          ? '积分不足'
          : msg.includes('429')
            ? '任务过多'
            : '转换失败',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsConverting(false);
    }
  };

  const handleCancel = async (taskId: string) => {
    try {
      await cancelTaskAction({ taskId });
      toast({ title: '任务已取消' });
      refetchTasks();
    } catch {
      toast({ title: '取消失败', variant: 'destructive' });
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'pending': return <Clock className="h-3.5 w-3.5 text-yellow-500" />;
      case 'processing': return <Loader2 className="h-3.5 w-3.5 text-blue-500 animate-spin" />;
      case 'completed': return <CheckCircle className="h-3.5 w-3.5 text-green-500" />;
      case 'failed': return <XCircle className="h-3.5 w-3.5 text-red-500" />;
      default: return null;
    }
  };

  return (
    <div className="space-y-6">
      {/* Conversion Form */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Video className="h-5 w-5 text-blue-500" />
            转换为视频
          </CardTitle>
          <CardDescription>
            {selectedAnimation
              ? `已将 "${selectedAnimation.title}" 设为转换目标（消耗 5 积分）`
              : '选择动画并配置视频参数（消耗 5 积分）'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {/* 动画选择 */}
            <div>
              <label className="text-sm font-medium mb-1.5 block">选择动画</label>
              {allAnimations.length === 0 ? (
                <Alert>
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>
                    还没有动画。请前往第 2 步生成一个。
                  </AlertDescription>
                </Alert>
              ) : (
                <Select
                  value={targetAnimId}
                  onValueChange={() => {}}
                  disabled={!!selectedAnimation}
                >
                  <SelectTrigger>
                    <SelectValue
                      placeholder={
                        selectedAnimation
                          ? `${selectedAnimation.title}（流水线）`
                          : '选择一个动画'
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {allAnimations.map((anim) => (
                      <SelectItem key={anim.id} value={anim.id}>
                        {anim.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            {/* 视频设置 */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div>
                <label className="text-sm font-medium mb-1.5 block">格式</label>
                <Select value={format} onValueChange={(v) => setFormat(v as 'mp4' | 'webm')}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="mp4">MP4</SelectItem>
                    <SelectItem value="webm">WebM</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium mb-1.5 block">分辨率</label>
                <Select value={resolution} onValueChange={(v) => setResolution(v as '720p' | '1080p')}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="720p">720p</SelectItem>
                    <SelectItem value="1080p">1080p</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium mb-1.5 block">帧率</label>
                <Select value={fps.toString()} onValueChange={(v) => setFps(parseInt(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="15">15</SelectItem>
                    <SelectItem value="24">24</SelectItem>
                    <SelectItem value="30">30</SelectItem>
                    <SelectItem value="60">60</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium mb-1.5 block">时长</label>
                <Select value={duration.toString()} onValueChange={(v) => setDuration(parseInt(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="3">3 秒</SelectItem>
                    <SelectItem value="5">5 秒</SelectItem>
                    <SelectItem value="10">10 秒</SelectItem>
                    <SelectItem value="15">15 秒</SelectItem>
                    <SelectItem value="30">30 秒</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <Button
              onClick={handleConvert}
              disabled={isConverting || !targetAnimId || allAnimations.length === 0}
              className="w-full gap-2"
            >
              {isConverting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  启动转换中...
                </>
              ) : (
                <>
                  <Video className="h-4 w-4" />
                  开始转换 (5 积分)
                </>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 任务历史 */}
      {tasks && tasks.length > 0 && (
        <div>
          <p className="text-xs text-muted-foreground mb-2">转换任务：</p>
          <div className="space-y-2">
            {(tasks as PipelineVideoTask[]).map((task) => (
              <div
                key={task.id}
                className="bg-muted/50 rounded-lg p-4"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      {getStatusIcon(task.status)}
                      <span className="text-sm font-medium">
                        {task.animation?.title || '未命名'}
                      </span>
                      <Badge variant={
                        task.status === 'completed' ? 'secondary' :
                        task.status === 'failed' ? 'destructive' :
                        task.status === 'processing' ? 'default' : 'outline'
                      } className="text-xs">
                        {task.status === 'pending' ? '等待中' : task.status === 'processing' ? '处理中' : task.status === 'completed' ? '已完成' : '失败'}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {task.videoFormat.toUpperCase()} · {task.resolution} · {task.fps}fps · {task.duration}秒
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {task.status === 'completed' && task.videoUrl && (
                      <Button size="sm" asChild>
                        <a href={task.videoUrl} download className="flex items-center gap-1.5">
                          <Download className="h-3.5 w-3.5" /> 下载
                        </a>
                      </Button>
                    )}
                    {(task.status === 'pending' || task.status === 'processing') && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleCancel(task.id)}
                        className="text-destructive hover:text-destructive"
                      >
                        <XCircle className="h-3.5 w-3.5 mr-1" /> 取消
                      </Button>
                    )}
                  </div>
                </div>
                {task.status === 'failed' && task.errorMessage && (
                  <Alert variant="destructive" className="mt-2">
                    <AlertDescription className="text-xs">{task.errorMessage}</AlertDescription>
                  </Alert>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Main Pipeline Page
// ============================================================================

export function PipelinePage() {
  const [currentStep, setCurrentStep] = useState<PipelineStep>(1);

  // Pipeline shared state
  const [optimizedPrompt, setOptimizedPrompt] = useState<string>('');
  const [pipelineAnimation, setPipelineAnimation] = useState<PipelineAnimation | null>(null);

  // Data queries
  const { data: animations } = useQuery(getHtmlAnimations);
  const animList = (animations as PipelineAnimation[]) || [];

  const contentRef = useRef<HTMLDivElement>(null);

  const goToStep = (step: PipelineStep) => {
    setCurrentStep(step);
    setTimeout(() => {
      contentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const handleReset = () => {
    setCurrentStep(1);
    setOptimizedPrompt('');
    setPipelineAnimation(null);
  };

  const handleStep1Complete = (optimized: string, original: string) => {
    setOptimizedPrompt(optimized);
    goToStep(2);
  };

  const handleStep2Complete = (animation: PipelineAnimation) => {
    setPipelineAnimation(animation);
    goToStep(3);
  };

  return (
    <div className="container mx-auto max-w-4xl px-4 py-8">
      {/* Header */}
      <div className="mb-6 text-center">
        <h1 className="text-3xl font-bold mb-2">AI 内容流水线</h1>
        <p className="text-muted-foreground text-sm">
          提示词优化 → 动画生成 → 视频转换，一站式完成
        </p>
      </div>

      {/* Step Indicator */}
      <StepIndicator current={currentStep} />

      {/* Step Content */}
      <div ref={contentRef}>
        {currentStep === 1 && (
          <Step1PromptOptimize onComplete={handleStep1Complete} />
        )}
        {currentStep === 2 && (
          <Step2Generate
            prefillPrompt={optimizedPrompt}
            onComplete={handleStep2Complete}
            animations={animList}
          />
        )}
        {currentStep === 3 && (
          <Step3Convert
            selectedAnimation={pipelineAnimation}
            allAnimations={animList}
          />
        )}
      </div>

      {/* Footer Navigation */}
      <div className="mt-8 flex items-center justify-between border-t pt-4">
        <div className="flex items-center gap-2">
          {currentStep > 1 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => goToStep((currentStep - 1) as PipelineStep)}
              className="gap-1"
            >
              <ChevronRight className="h-4 w-4 rotate-180" />
              上一步
            </Button>
          )}
        </div>
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleReset}
            className="gap-1.5 text-muted-foreground"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重新开始
          </Button>
          {currentStep < 3 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => goToStep((currentStep + 1) as PipelineStep)}
              className="gap-1"
            >
              跳过此步
              <ChevronRight className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      {/* Links to standalone pages */}
      <div className="mt-6 text-center">
        <p className="text-xs text-muted-foreground">
          也可以使用独立页面：
          <Link to={routes.PromptOptimizerRoute.to} className="text-primary hover:underline ml-1">
            Prompt 优化
          </Link>
          <span className="mx-1">·</span>
          <Link to={routes.AnimationGeneratorRoute.to} className="text-primary hover:underline">
            动画生成
          </Link>
          <span className="mx-1">·</span>
          <Link to={routes.VideoConverterRoute.to} className="text-primary hover:underline">
            视频转换
          </Link>
        </p>
      </div>
    </div>
  );
}
