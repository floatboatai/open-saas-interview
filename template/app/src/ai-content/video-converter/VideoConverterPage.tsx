import { useState, useEffect } from 'react';
import { useQuery, useAction } from 'wasp/client/operations';
import { Link, routes } from 'wasp/client/router';
import {
  createVideoConversionTask,
  getVideoTasks,
  cancelVideoTask
} from 'wasp/client/operations';
import { getHtmlAnimations } from 'wasp/client/operations';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../client/components/ui/card';
import { Button } from '../../client/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../client/components/ui/select';
import { Badge } from '../../client/components/ui/badge';
import { Alert, AlertDescription } from '../../client/components/ui/alert';
import { Loader2, Video, Download, XCircle, Clock, CheckCircle, AlertCircle, RefreshCw } from 'lucide-react';
import { toast } from '../../client/components/ui/use-toast';

// ============================================================================
// Video Converter Page - 视频转换器
// ============================================================================

export function VideoConverterPage() {
  const [selectedAnimationId, setSelectedAnimationId] = useState<string>('');
  const [format, setFormat] = useState<'mp4' | 'webm'>('mp4');
  const [resolution, setResolution] = useState<'720p' | '1080p'>('720p');
  const [fps, setFps] = useState<number>(30);
  const [duration, setDuration] = useState<number>(5);
  const [isConverting, setIsConverting] = useState(false);

  // 支持从 URL 参数预填动画 ID（来自动画生成器）
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const animationId = params.get('animationId');
    if (animationId) {
      setSelectedAnimationId(animationId);
    }
  }, []);

  const { data: animations, isLoading: isLoadingAnimations, refetch: refetchAnimations } = useQuery(getHtmlAnimations);
  const { data: tasks, isLoading: isLoadingTasks, refetch: refetchTasks } = useQuery(getVideoTasks);
  const cancelTaskAction = useAction(cancelVideoTask);
  const createTaskAction = useAction(createVideoConversionTask);

  const handleConvert = async () => {
    if (!selectedAnimationId) {
      toast({
        title: '请选择动画',
        description: '选择一个要转换为视频的动画',
        variant: 'destructive',
      });
      return;
    }

    setIsConverting(true);
    try {
      await createTaskAction({
        animationId: selectedAnimationId,
        format,
        resolution,
        fps,
        duration,
      });

      toast({
        title: '视频转换已启动！',
        description: '你的视频正在生成中，这可能需要几分钟时间。',
      });

      setSelectedAnimationId('');
      refetchTasks();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '启动转换失败';

      if (errorMessage.includes('402')) {
        toast({
          title: '积分不足',
          description: '转换视频需要 5 积分，请升级你的套餐。',
          variant: 'destructive',
        });
      } else if (errorMessage.includes('429')) {
        toast({
          title: '任务过多',
          description: '你已达到最大 3 个并发视频转换任务的限制。',
          variant: 'destructive',
        });
      } else {
        toast({
          title: '转换失败',
          description: errorMessage,
          variant: 'destructive',
        });
      }
    } finally {
      setIsConverting(false);
    }
  };

  const handleCancel = async (taskId: string) => {
    if (!window.confirm('确定要取消这个转换任务吗？')) return;
    try {
      await cancelTaskAction({ taskId });
      toast({
        title: '任务已取消',
        description: '视频转换任务已取消',
      });
      refetchTasks();
    } catch (error) {
      toast({
        title: '取消失败',
        description: error instanceof Error ? error.message : '取消失败',
        variant: 'destructive',
      });
    }
  };

  return (
    <div className="container mx-auto max-w-6xl px-4 py-8">
      <div className="mb-8">
        <h1 className="text-4xl font-bold mb-2">🎬 视频转换器</h1>
        <p className="text-muted-foreground text-lg">
          将你的 HTML 动画转换为 MP4 或 WebM 视频文件
        </p>
      </div>

      {/* 转换表单 */}
      <Card className="mb-8">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Video className="h-5 w-5" />
            将动画转换为视频
          </CardTitle>
          <CardDescription>
            选择动画并配置视频参数（每次转换消耗 5 积分）
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {/* 动画选择 */}
            <div>
              <label className="text-sm font-medium mb-2 block">选择动画</label>
              {isLoadingAnimations ? (
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  加载动画中...
                </div>
              ) : !animations || animations.length === 0 ? (
                <Alert>
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>
                    未找到动画。{' '}
                    <Link to={routes.AnimationGeneratorRoute.to} className="font-medium underline">
                      创建一个动画
                    </Link>
                    {' '}先。
                  </AlertDescription>
                </Alert>
              ) : (
                <Select value={selectedAnimationId} onValueChange={setSelectedAnimationId}>
                  <SelectTrigger>
                    <SelectValue placeholder="选择一个动画" />
                  </SelectTrigger>
                  <SelectContent>
                    {animations.map((anim) => (
                      <SelectItem key={anim.id} value={anim.id}>
                        {anim.title} ({new Date(anim.createdAt).toLocaleDateString('zh-CN')})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            {/* 视频设置 */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {/* 格式 */}
              <div>
                <label className="text-sm font-medium mb-2 block">格式</label>
                <Select value={format} onValueChange={(v) => setFormat(v as 'mp4' | 'webm')}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="mp4">MP4</SelectItem>
                    <SelectItem value="webm">WebM</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* 分辨率 */}
              <div>
                <label className="text-sm font-medium mb-2 block">分辨率</label>
                <Select value={resolution} onValueChange={(v) => setResolution(v as '720p' | '1080p')}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="720p">720p</SelectItem>
                    <SelectItem value="1080p">1080p</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* 帧率 */}
              <div>
                <label className="text-sm font-medium mb-2 block">帧率</label>
                <Select value={fps.toString()} onValueChange={(v) => setFps(parseInt(v))}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="15">15 FPS</SelectItem>
                    <SelectItem value="24">24 FPS</SelectItem>
                    <SelectItem value="30">30 FPS</SelectItem>
                    <SelectItem value="60">60 FPS</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* 时长 */}
              <div>
                <label className="text-sm font-medium mb-2 block">时长（秒）</label>
                <Select value={duration.toString()} onValueChange={(v) => setDuration(parseInt(v))}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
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

            {/* 转换按钮 */}
            <Button
              onClick={handleConvert}
              disabled={isConverting || !selectedAnimationId}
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
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>转换历史</CardTitle>
              <CardDescription>
                查看你的视频转换任务并下载已完成的视频
              </CardDescription>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => refetchTasks()}
              disabled={isLoadingTasks}
              className="gap-1.5"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoadingTasks ? 'animate-spin' : ''}`} />
              刷新
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {isLoadingTasks ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : !tasks || tasks.length === 0 ? (
            <div className="text-center py-12">
              <AlertCircle className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
              <p className="text-muted-foreground">还没有转换任务</p>
              <p className="text-sm text-muted-foreground mt-2">
                你的视频转换任务将显示在这里
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {tasks.map((task) => (
                <TaskCard
                  key={task.id}
                  task={task}
                  onCancel={() => handleCancel(task.id)}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ============================================================================
// 任务卡片组件
// ============================================================================

interface TaskCardProps {
  task: {
    id: string;
    status: string;
    videoUrl: string | null;
    videoFormat: string;
    resolution: string;
    fps: number;
    duration: number;
    retryCount: number;
    errorMessage: string | null;
    startedAt: Date | null;
    completedAt: Date | null;
    createdAt: Date;
    animation?: {
      title: string;
    };
  };
  onCancel: () => void;
}

function TaskCard({ task, onCancel }: TaskCardProps) {
  const getStatusIcon = () => {
    switch (task.status) {
      case 'pending':
        return <Clock className="h-4 w-4 text-yellow-500" />;
      case 'processing':
        return <Loader2 className="h-4 w-4 text-blue-500 animate-spin" />;
      case 'completed':
        return <CheckCircle className="h-4 w-4 text-green-500" />;
      case 'failed':
        return <XCircle className="h-4 w-4 text-red-500" />;
      default:
        return null;
    }
  };

  const getStatusBadge = () => {
    const statusMap: Record<string, string> = {
      pending: '等待中',
      processing: '处理中',
      completed: '已完成',
      failed: '失败',
    };

    const variants: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
      pending: 'outline',
      processing: 'default',
      completed: 'secondary',
      failed: 'destructive',
    };

    return (
      <Badge variant={variants[task.status] || 'outline'} className="gap-1">
        {getStatusIcon()}
        {statusMap[task.status] || task.status}
      </Badge>
    );
  };

  return (
    <Card>
      <CardContent className="pt-6">
        <div className="flex items-start justify-between mb-4">
          <div className="flex-1">
            <div className="flex items-center gap-3 mb-2">
              <h3 className="font-semibold">{task.animation?.title || '未命名动画'}</h3>
              {getStatusBadge()}
              {task.retryCount > 0 && (
                <Badge variant="outline">
                  重试 {task.retryCount}
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-4 text-sm text-muted-foreground">
              <span>{task.videoFormat.toUpperCase()}</span>
              <span>{task.resolution}</span>
              <span>{task.fps} FPS</span>
              <span>{task.duration} 秒</span>
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              创建时间：{new Date(task.createdAt).toLocaleString('zh-CN')}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {task.status === 'completed' && task.videoUrl && (
              <Button size="sm" asChild>
                <a href={task.videoUrl} download className="flex items-center gap-2">
                  <Download className="h-4 w-4" />
                  下载
                </a>
              </Button>
            )}
            {(task.status === 'pending' || task.status === 'processing') && (
              <Button
                variant="ghost"
                size="sm"
                onClick={onCancel}
                className="text-destructive hover:text-destructive"
              >
                <XCircle className="h-4 w-4 mr-2" />
                取消
              </Button>
            )}
          </div>
        </div>

        {/* 错误信息 */}
        {task.status === 'failed' && task.errorMessage && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{task.errorMessage}</AlertDescription>
          </Alert>
        )}

        {/* 进度信息 */}
        {task.status === 'processing' && task.startedAt && (
          <div className="text-sm text-muted-foreground">
            开始处理：{new Date(task.startedAt).toLocaleString('zh-CN')}
          </div>
        )}

        {task.status === 'completed' && task.completedAt && (
          <div className="text-sm text-muted-foreground">
            完成时间：{new Date(task.completedAt).toLocaleString('zh-CN')}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
