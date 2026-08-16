import { useState, useEffect } from 'react';
import { useQuery, useAction } from 'wasp/client/operations';
import { Link, routes } from 'wasp/client/router';
import { generateHtmlAnimation, getHtmlAnimations, deleteHtmlAnimation } from 'wasp/client/operations';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../client/components/ui/card';
import { Button } from '../../client/components/ui/button';
import { Textarea } from '../../client/components/ui/textarea';
import { Input } from '../../client/components/ui/input';
import { Badge } from '../../client/components/ui/badge';
import { Loader2, Play, Trash2, Code, AlertCircle, ArrowRight, Copy, Video } from 'lucide-react';
import { toast } from '../../client/components/ui/use-toast';

// ============================================================================
// Animation Generator Page - 动画生成器
// ============================================================================

export function AnimationGeneratorPage() {
  const [prompt, setPrompt] = useState('');
  const [title, setTitle] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  // 本地状态：操作完成后立即显示新结果
  const [animationsList, setAnimationsList] = useState<any[]>([]);
  const [isInitialLoad, setIsInitialLoad] = useState(true);

  // 支持从 URL 参数预填提示词（来自提示词优化器）
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const prefilledPrompt = params.get('prompt');
    if (prefilledPrompt) {
      setPrompt(prefilledPrompt);
    }
  }, []);

  const { data: animations, isLoading: isLoadingHistory, refetch } = useQuery(getHtmlAnimations);
  const generateAction = useAction(generateHtmlAnimation);
  const deleteAction = useAction(deleteHtmlAnimation);

  // 同步远程数据到本地
  if (animations && isInitialLoad) {
    setAnimationsList(animations);
    setIsInitialLoad(false);
  }

  const displayList = animations && animations.length > 0 ? animations : animationsList;

  const handleGenerate = async () => {
    if (!prompt.trim()) {
      toast({
        title: '请输入描述',
        description: '描述你想要的动画效果',
        variant: 'destructive',
      });
      return;
    }

    if (!title.trim()) {
      toast({
        title: '请输入标题',
        description: '给你的动画起个名字',
        variant: 'destructive',
      });
      return;
    }

    setIsGenerating(true);
    try {
      const result = await generateAction({ prompt, title });

      toast({
        title: '动画生成成功！',
        description: '你的 HTML 动画已创建并保存',
      });

      setPrompt('');
      setTitle('');
      // 立即把新结果添加到本地列表头部
      if (result) {
        setAnimationsList((prev) => [result, ...prev]);
      }
      // 后台刷新完整列表
      refetch();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '生成动画失败';

      if (errorMessage.includes('402')) {
        toast({
          title: '积分不足',
          description: '生成动画需要 3 积分，请升级你的套餐。',
          variant: 'destructive',
        });
      } else {
        toast({
          title: '生成失败',
          description: errorMessage,
          variant: 'destructive',
        });
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('确定要删除这个动画吗？')) return;
    try {
      await deleteAction({ id });
      toast({
        title: '已删除',
        description: '动画记录已删除',
      });
      refetch();
    } catch (error) {
      toast({
        title: '删除失败',
        description: error instanceof Error ? error.message : '删除失败',
        variant: 'destructive',
      });
    }
  };

  return (
    <div className="container mx-auto max-w-6xl px-4 py-8">
      <div className="mb-8">
        <h1 className="text-4xl font-bold mb-2">🎨 动画生成器</h1>
        <p className="text-muted-foreground text-lg">
          用自然语言描述你想要的动画，AI 自动生成 HTML/CSS/JS 动画代码
        </p>
      </div>

      {/* 输入区域 */}
      <Card className="mb-8">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Play className="h-5 w-5" />
            生成动画
          </CardTitle>
          <CardDescription>
            描述你想要的动画效果并给它起个标题
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium mb-1 block">标题</label>
              <Input
                placeholder="例如：弹跳小球、粒子效果、加载旋转器"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={200}
                disabled={isGenerating}
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1 block">描述</label>
              <Textarea
                placeholder="描述你的动画效果...（例如：'一个彩色的弹跳小球，带有阴影缩放效果，在渐变背景上'）"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="min-h-[150px]"
                disabled={isGenerating}
              />
            </div>
            <div className="flex items-center justify-between">
              <div className="text-sm text-muted-foreground">
                {prompt.length} 字符
                {prompt.length > 10000 && (
                  <span className="text-destructive ml-2">
                    （最多 10,000 字符）
                  </span>
                )}
              </div>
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
                    <Play className="h-4 w-4" />
                    生成动画 (3 积分)
                  </>
                )}
              </Button>
            </div>

            {/* 模板示例 */}
            <div className="pt-4 border-t">
              <p className="text-xs text-muted-foreground mb-2">模板：</p>
              <div className="flex flex-wrap gap-2">
                {[
                  { title: '弹跳小球', prompt: '一个彩色的弹跳小球，带有阴影缩放效果，在渐变背景上' },
                  { title: '加载旋转器', prompt: '一个平滑旋转的加载动画，带有 3 个彩色弧线和脉动中心点' },
                  { title: '粒子效果', prompt: '从底部升起的漂浮粒子，淡入淡出，带有轻微的水平漂移' },
                ].map((t) => (
                  <Button
                    key={t.title}
                    variant="outline"
                    size="sm"
                    className="text-xs"
                    onClick={() => {
                      setTitle(t.title);
                      setPrompt(t.prompt);
                    }}
                  >
                    {t.title}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 动画历史 */}
      <Card>
        <CardHeader>
          <CardTitle>你的动画</CardTitle>
          <CardDescription>
            查看和管理你生成的 HTML 动画
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoadingHistory ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : !displayList || displayList.length === 0 ? (
            <div className="text-center py-12">
              <AlertCircle className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
              <p className="text-muted-foreground">还没有动画</p>
              <p className="text-sm text-muted-foreground mt-2">
                你生成的动画将显示在这里
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {displayList.map((anim) => (
                <AnimationCard
                  key={anim.id}
                  animation={anim}
                  onDelete={() => handleDelete(anim.id)}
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
// 动画卡片组件
// ============================================================================

interface AnimationCardProps {
  animation: {
    id: string;
    title: string;
    prompt: string;
    htmlCode: string;
    status: string;
    createdAt: Date;
  };
  onDelete: () => void;
}

function AnimationCard({ animation, onDelete }: AnimationCardProps) {
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const handleCopyCode = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(animation.htmlCode);
      } else {
        // Fallback for non-secure contexts (HTTP)
        const textarea = document.createElement('textarea');
        textarea.value = animation.htmlCode;
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      toast({ title: 'HTML 代码已复制' });
    } catch {
      toast({ title: '复制失败', variant: 'destructive' });
    }
  };

  return (
    <Card className="relative">
      <CardContent className="pt-6">
        <div className="flex items-start justify-between mb-4">
          <div className="flex-1">
            <div className="flex items-center gap-3 mb-2">
              <Badge variant="outline" className="gap-1">
                <Code className="h-3 w-3" />
                {animation.status}
              </Badge>
            </div>
            <h3 className="text-lg font-semibold">{animation.title}</h3>
            <p className="text-sm text-muted-foreground mt-1 line-clamp-2">
              {animation.prompt}
            </p>
            <p className="text-xs text-muted-foreground mt-2">
              {new Date(animation.createdAt).toLocaleString('zh-CN')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsPreviewOpen(!isPreviewOpen)}
              className="gap-1.5"
            >
              <Play className="h-3.5 w-3.5" />
              {isPreviewOpen ? '关闭' : '预览'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleCopyCode}
              className="gap-1.5"
            >
              <Copy className="h-3.5 w-3.5" />
              复制
            </Button>
            <a href={`${routes.VideoConverterRoute.to}?animationId=${animation.id}`}>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
              >
                <Video className="h-3.5 w-3.5" />
                转换视频
              </Button>
            </a>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (window.confirm(`确定要删除 "${animation.title}" 吗？`)) {
                  onDelete();
                }
              }}
              className="text-destructive hover:text-destructive"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* HTML 预览（沙箱） */}
        {isPreviewOpen && (
          <div className="border rounded-md overflow-hidden">
            <iframe
              srcDoc={animation.htmlCode}
              sandbox="allow-scripts"
              className="w-full h-[400px] bg-white"
              title={`预览：${animation.title}`}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
