import { useState } from 'react';
import { useQuery, useAction } from 'wasp/client/operations';
import { Link, routes } from 'wasp/client/router';
import { optimizePrompt, getPromptOptimizations, deletePromptOptimization } from 'wasp/client/operations';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../client/components/ui/card';
import { Button } from '../../client/components/ui/button';
import { Textarea } from '../../client/components/ui/textarea';
import { Badge } from '../../client/components/ui/badge';
import { Loader2, Sparkles, Trash2, TrendingUp, AlertCircle, Copy, ArrowRight } from 'lucide-react';
import { toast } from '../../client/components/ui/use-toast';

// ============================================================================
// Prompt Optimizer Page - 提示词优化器
// ============================================================================

export function PromptOptimizerPage() {
  const [inputPrompt, setInputPrompt] = useState('');
  const [isOptimizing, setIsOptimizing] = useState(false);
  // 本地状态：操作完成后立即显示新结果（不等 refetch）
  const [optimizationsList, setOptimizationsList] = useState<any[]>([]);
  const [isInitialLoad, setIsInitialLoad] = useState(true);

  const { data: optimizations, isLoading: isLoadingHistory, refetch } = useQuery(getPromptOptimizations);

  // 同步远程数据到本地
  if (optimizations && isInitialLoad) {
    setOptimizationsList(optimizations);
    setIsInitialLoad(false);
  }

  const optimizePromptAction = useAction(optimizePrompt);
  const deleteOptimizationAction = useAction(deletePromptOptimization);

  // 最新一条优化结果（用于顶部展示框）
  const displayList = optimizations && optimizations.length > 0 ? optimizations : optimizationsList;
  const latestOptimization = displayList && displayList.length > 0 ? displayList[0] : null;

  const handleOptimize = async () => {
    if (!inputPrompt.trim()) {
      toast({
        title: '请输入提示词',
        description: '输入你想要优化的提示词',
        variant: 'destructive',
      });
      return;
    }

    setIsOptimizing(true);
    try {
      const result = await optimizePromptAction({ prompt: inputPrompt });

      toast({
        title: '提示词优化成功！',
        description: '你的提示词已改进并保存到历史记录',
      });

      setInputPrompt('');
      // 立即把新结果添加到本地列表头部
      if (result) {
        setOptimizationsList((prev) => [result, ...prev]);
      }
      // 后台刷新完整列表
      refetch();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : '优化提示词失败';

      if (errorMessage.includes('402')) {
        toast({
          title: '积分不足',
          description: '优化提示词需要 1 积分，请升级你的套餐。',
          variant: 'destructive',
        });
      } else {
        toast({
          title: '优化失败',
          description: errorMessage,
          variant: 'destructive',
        });
      }
    } finally {
      setIsOptimizing(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('确定要删除这条优化记录吗？')) return;
    try {
      await deleteOptimizationAction({ id });
      toast({
        title: '已删除',
        description: '优化记录已删除',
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
        <h1 className="text-4xl font-bold mb-2">✨ 提示词优化器</h1>
        <p className="text-muted-foreground text-lg">
          使用 AI 智能优化你的提示词，多维度评分，提升 AI 输出质量
        </p>
      </div>

      {/* 输入区域 */}
      <Card className="mb-8">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5" />
            优化你的提示词
          </CardTitle>
          <CardDescription>
            输入提示词，AI 将自动优化并给出具体的改进建议
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Textarea
            placeholder="在此输入你的提示词...（例如：'创建一个带悬停动画的按钮'）"
            value={inputPrompt}
            onChange={(e) => setInputPrompt(e.target.value)}
            className="min-h-[150px] mb-4"
            disabled={isOptimizing}
          />
          <div className="flex items-center justify-between">
            <div className="text-sm text-muted-foreground">
              {inputPrompt.length} 字符
              {inputPrompt.length > 10000 && (
                <span className="text-destructive ml-2">
                  （最多 10,000 字符）
                </span>
              )}
            </div>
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

          {/* 模板示例 */}
          <div className="pt-4 border-t">
            <p className="text-xs text-muted-foreground mb-2">模板：</p>
            <div className="flex flex-wrap gap-2">
              {[
                '创建一个带悬停动画的按钮',
                '编写一个按日期排序对象数组的函数',
                '设计一个带有首屏区的响应式落地页',
              ].map((t) => (
                <Button
                  key={t}
                  variant="outline"
                  size="sm"
                  className="text-xs"
                  onClick={() => setInputPrompt(t)}
                >
                  {t.length > 15 ? t.slice(0, 15) + '...' : t}
                </Button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 最新优化结果展示框 */}
      {latestOptimization && (
        <Card className="mb-8 border-primary/30 bg-primary/5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-primary" />
              最新优化结果
              <Badge variant="default" className="bg-green-600 gap-1">
                {latestOptimization.scoreBefore} → {latestOptimization.scoreAfter}
                {latestOptimization.scoreAfter - latestOptimization.scoreBefore > 0 && (
                  <> (+{latestOptimization.scoreAfter - latestOptimization.scoreBefore})</>
                )}
              </Badge>
            </CardTitle>
            <CardDescription>
              {new Date(latestOptimization.createdAt).toLocaleString('zh-CN')}
              {' · '}
              {latestOptimization.iterations} 轮迭代
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              <div>
                <h4 className="text-sm font-semibold mb-2 text-muted-foreground">原始提示词</h4>
                <div className="bg-muted p-3 rounded-md">
                  <p className="text-sm whitespace-pre-wrap">{latestOptimization.originalPrompt}</p>
                </div>
              </div>
              <div>
                <h4 className="text-sm font-semibold mb-2 text-primary">优化后的提示词</h4>
                <div className="bg-background border border-primary/20 p-3 rounded-md">
                  <p className="text-sm whitespace-pre-wrap">{latestOptimization.optimizedPrompt}</p>
                </div>
              </div>
              {Array.isArray(latestOptimization.suggestions) && latestOptimization.suggestions.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold mb-2 text-muted-foreground">改进建议</h4>
                  <ul className="space-y-1">
                    {(latestOptimization.suggestions as string[]).map((s, i) => (
                      <li key={i} className="flex items-start gap-2 text-sm">
                        <span className="text-primary font-semibold">{i + 1}.</span>
                        <span>{s}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="flex gap-2 pt-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  onClick={async () => {
                    try {
                      if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(latestOptimization.optimizedPrompt);
                      } else {
                        const textarea = document.createElement('textarea');
                        textarea.value = latestOptimization.optimizedPrompt;
                        textarea.style.position = 'fixed';
                        textarea.style.left = '-9999px';
                        document.body.appendChild(textarea);
                        textarea.select();
                        document.execCommand('copy');
                        document.body.removeChild(textarea);
                      }
                      toast({ title: '已复制到剪贴板' });
                    } catch {
                      toast({ title: '复制失败', variant: 'destructive' });
                    }
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  复制优化结果
                </Button>
                <Link to={routes.AnimationGeneratorRoute.to}>
                  <Button size="sm" className="gap-1.5">
                    <ArrowRight className="h-3.5 w-3.5" />
                    用于生成动画
                  </Button>
                </Link>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 优化历史 */}
      <Card>
        <CardHeader>
          <CardTitle>优化历史</CardTitle>
          <CardDescription>
            查看你过去的提示词优化记录及其改进情况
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
              <p className="text-muted-foreground">还没有优化记录</p>
              <p className="text-sm text-muted-foreground mt-2">
                优化后的提示词将显示在这里
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {displayList.map((opt) => (
                <OptimizationCard
                  key={opt.id}
                  optimization={opt}
                  onDelete={() => handleDelete(opt.id)}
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
// 优化记录卡片组件
// ============================================================================

interface OptimizationCardProps {
  optimization: {
    id: string;
    originalPrompt: string;
    optimizedPrompt: string;
    scoreBefore: number;
    scoreAfter: number;
    suggestions: unknown;
    iterations: number;
    createdAt: Date;
  };
  onDelete: () => void;
}

function OptimizationCard({ optimization, onDelete }: OptimizationCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const scoreImprovement = optimization.scoreAfter - optimization.scoreBefore;

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(optimization.optimizedPrompt);
      } else {
        // Fallback for non-secure contexts (HTTP)
        const textarea = document.createElement('textarea');
        textarea.value = optimization.optimizedPrompt;
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      toast({ title: '已复制到剪贴板' });
    } catch {
      toast({ title: '复制失败', variant: 'destructive' });
    }
  };

  return (
    <Card className="relative">
      <CardContent className="pt-6">
        {/* 头部 - 分数对比 */}
        <div className="flex items-start justify-between mb-4">
          <div className="flex-1">
            <div className="flex items-center gap-3 mb-2">
              <Badge variant="outline" className="gap-1">
                <TrendingUp className="h-3 w-3" />
                评分：{optimization.scoreBefore} → {optimization.scoreAfter}
              </Badge>
              {scoreImprovement > 0 && (
                <Badge variant="default" className="bg-green-600">
                  +{scoreImprovement}
                </Badge>
              )}
              <Badge variant="secondary">
                {optimization.iterations} 轮迭代
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {new Date(optimization.createdAt).toLocaleString('zh-CN')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleCopy}
              className="gap-1.5"
            >
              <Copy className="h-3.5 w-3.5" />
              复制
            </Button>
            <Link to={routes.AnimationGeneratorRoute.to}>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
              >
                <ArrowRight className="h-3.5 w-3.5" />
                用于生成动画
              </Button>
            </Link>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsExpanded(!isExpanded)}
            >
              {isExpanded ? '收起' : '展开'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (window.confirm('确定要删除这条优化记录吗？')) {
                  onDelete();
                }
              }}
              className="text-destructive hover:text-destructive"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* 原始提示词（始终可见） */}
        <div className="mb-4">
          <h4 className="text-sm font-semibold mb-2 text-muted-foreground">原始提示词</h4>
          <div className="bg-muted p-3 rounded-md">
            <p className="text-sm whitespace-pre-wrap">{optimization.originalPrompt}</p>
          </div>
        </div>

        {/* 优化后的提示词（可展开） */}
        {isExpanded && (
          <>
            <div className="mb-4">
              <h4 className="text-sm font-semibold mb-2 text-muted-foreground">优化后的提示词</h4>
              <div className="bg-primary/5 border border-primary/20 p-3 rounded-md">
                <p className="text-sm whitespace-pre-wrap">{optimization.optimizedPrompt}</p>
              </div>
            </div>

            {/* 改进建议 */}
            {Array.isArray(optimization.suggestions) && optimization.suggestions.length > 0 && (
              <div>
                <h4 className="text-sm font-semibold mb-2 text-muted-foreground">应用的改进建议</h4>
                <ul className="space-y-2">
                  {(optimization.suggestions as string[]).map((suggestion, index) => (
                    <li key={index} className="flex items-start gap-2 text-sm">
                      <span className="text-primary font-semibold">{index + 1}.</span>
                      <span>{suggestion}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
