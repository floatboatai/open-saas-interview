import { Link, routes } from "wasp/client/router";
import { useAuth } from "wasp/client/auth";
import { Sparkles, Palette, Film, ArrowRight, Zap, Shield, Star, Workflow } from "lucide-react";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Badge } from "../client/components/ui/badge";

// ============================================================================
// AI Content Platform - Dashboard Home Page
// Provides entry points to all 3 AI features:
// 1. Prompt Optimizer
// 2. Animation Generator
// 3. Video Converter
// ============================================================================

const features = [
  {
    title: "⚡ 一键流水线",
    description: "提示词优化 → 动画生成 → 视频转换，三步一站式完成，自动传递结果。",
    icon: Workflow,
    route: routes.PipelineRoute.to,
    color: "from-amber-500 to-orange-600",
    badge: "推荐",
    features: ["智能串联", "结果自动传递", "一键完成"],
  },
  {
    title: "✨ Prompt 优化",
    description: "使用 Claude AI 智能优化你的提示词，提升 AI 输出质量。支持多轮迭代优化，量化评分改进。",
    icon: Sparkles,
    route: routes.PromptOptimizerRoute.to,
    color: "from-violet-500 to-purple-600",
    badge: "AI 驱动",
    features: ["智能评分", "多轮迭代", "弱点分析"],
  },
  {
    title: "🎨 动画生成",
    description: "用自然语言描述你想要的动画，AI 自动生成完整的 HTML/CSS/JS 动画代码。",
    icon: Palette,
    route: routes.AnimationGeneratorRoute.to,
    color: "from-pink-500 to-rose-600",
    badge: "创意工具",
    features: ["安全沙箱", "响应式设计", "即时预览"],
  },
  {
    title: "🎬 视频转换",
    description: "将 HTML 动画转换为高质量视频，支持多种分辨率、帧率和格式。",
    icon: Film,
    route: routes.VideoConverterRoute.to,
    color: "from-blue-500 to-cyan-600",
    badge: "多媒体",
    features: ["720p/1080p", "MP4/WebM", "批量处理"],
  },
];

export function DashboardPage() {
  const { data: user } = useAuth();

  return (
    <div className="bg-gradient-to-br from-background to-muted/20 min-h-screen py-10 lg:mt-10">
      <div className="mx-auto max-w-7xl px-6 lg:px-8">
        {/* Hero Section */}
        <div className="mx-auto max-w-3xl text-center">
          <Badge variant="secondary" className="mb-4 px-3 py-1">
            <Zap className="mr-1 h-3 w-3" />
            AI 内容创作平台
          </Badge>
          <h1 className="text-foreground mt-2 text-4xl font-bold tracking-tight sm:text-5xl lg:text-6xl">
            你好，{user?.username || user?.email?.split("@")[0] || "创作者"} 👋
          </h1>
          <p className="text-muted-foreground mt-6 text-lg leading-8">
            三大 AI 工具，助你高效创作。从提示词优化到动画生成，再到视频转换，一站式完成。
          </p>
          <div className="mt-6 flex items-center justify-center gap-4 text-sm">
            <div className="text-muted-foreground flex items-center gap-1">
              <Shield className="h-4 w-4 text-green-500" />
              <span>安全可靠</span>
            </div>
            <div className="text-muted-foreground flex items-center gap-1">
              <Star className="h-4 w-4 text-yellow-500" />
              <span>Claude AI 驱动</span>
            </div>
          </div>
        </div>

        {/* Features Grid */}
        <div className="mt-16 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {features.map((feature) => {
            const Icon = feature.icon;
            return (
              <Link key={feature.title} to={feature.route} className="group">
                <Card className="border-border/50 hover:border-primary/50 bg-card h-full transition-all duration-300 hover:shadow-xl">
                  <CardHeader>
                    <div className="flex items-start justify-between">
                      <div
                        className={`bg-gradient-to-br ${feature.color} flex h-12 w-12 items-center justify-center rounded-lg shadow-lg`}
                      >
                        <Icon className="h-6 w-6 text-white" />
                      </div>
                      <Badge variant="outline" className="text-xs">
                        {feature.badge}
                      </Badge>
                    </div>
                    <CardTitle className="mt-4 text-xl">{feature.title}</CardTitle>
                    <CardDescription className="line-clamp-2">
                      {feature.description}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-3">
                      <div className="flex flex-wrap gap-2">
                        {feature.features.map((f) => (
                          <Badge
                            key={f}
                            variant="secondary"
                            className="text-xs font-normal"
                          >
                            {f}
                          </Badge>
                        ))}
                      </div>
                      <Button
                        className="group-hover:bg-primary w-full transition-all"
                        variant="outline"
                      >
                        开始使用
                        <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-1" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>

        {/* Stats / Info Section */}
        <div className="mt-16">
          <Card className="border-border/50 bg-muted/30">
            <CardContent className="pt-6">
              <div className="grid gap-8 md:grid-cols-3">
                <div className="text-center">
                  <div className="text-3xl font-bold text-primary">3</div>
                  <p className="text-muted-foreground mt-1 text-sm">AI 工具</p>
                </div>
                <div className="text-center">
                  <div className="text-3xl font-bold text-primary">∞</div>
                  <p className="text-muted-foreground mt-1 text-sm">创作可能</p>
                </div>
                <div className="text-center">
                  <div className="text-3xl font-bold text-primary">24/7</div>
                  <p className="text-muted-foreground mt-1 text-sm">随时可用</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
