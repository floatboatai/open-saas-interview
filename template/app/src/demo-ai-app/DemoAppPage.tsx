import { Link } from 'react-router-dom';
import { ArrowRight, Code2, Video, Sparkles } from 'lucide-react';
import { Button } from '../client/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../client/components/ui/card';

export function DemoAppPage() {
  return (
    <div className="py-10 lg:mt-10">
      <div className="mx-auto max-w-7xl px-6 lg:px-8">
        <div className="mx-auto max-w-4xl text-center">
          <h2 className="text-foreground mt-2 text-4xl font-bold tracking-tight sm:text-5xl">
            <span className="text-primary">AI</span> Agent 项目
          </h2>
          <p className="text-muted-foreground mx-auto mt-6 max-w-2xl text-center text-lg leading-8">
            这是一个基于 AI 的 Agent 项目，包含三个核心功能：提示词优化器、HTML 动画生成器和动画转视频工具。
          </p>
        </div>

        <div className="mt-16 grid gap-8 md:grid-cols-3">
          {/* Prompt Optimizer */}
          <Card className="hover:shadow-lg transition-shadow">
            <CardHeader>
              <div className="flex items-center gap-2">
                <Sparkles className="h-6 w-6 text-primary" />
                <CardTitle>提示词优化器</CardTitle>
              </div>
              <CardDescription>
                优化您的 AI 提示词，提高输出质量和准确性
              </CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground mb-4">
                输入原始提示词，获得优化后的版本、评分和改进建议
              </p>
              <Link to="/prompt-optimizer">
                <Button className="w-full">
                  开始使用
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              </Link>
            </CardContent>
          </Card>

          {/* HTML Animation Generator */}
          <Card className="hover:shadow-lg transition-shadow">
            <CardHeader>
              <div className="flex items-center gap-2">
                <Code2 className="h-6 w-6 text-primary" />
                <CardTitle>HTML 动画生成器</CardTitle>
              </div>
              <CardDescription>
                将文字描述转换为 HTML + CSS 动画
              </CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground mb-4">
                描述您想要的动画效果，自动生成可执行的 HTML 代码
              </p>
              <Button className="w-full" disabled>
                即将推出
                <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </CardContent>
          </Card>

          {/* Animation to Video Converter */}
          <Card className="hover:shadow-lg transition-shadow">
            <CardHeader>
              <div className="flex items-center gap-2">
                <Video className="h-6 w-6 text-primary" />
                <CardTitle>动画转视频工具</CardTitle>
              </div>
              <CardDescription>
                将 HTML 动画转换为视频文件
              </CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground mb-4">
                上传 HTML 动画文件，导出为 MP4 或 WebM 格式
              </p>
              <Button className="w-full" disabled>
                即将推出
                <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </CardContent>
          </Card>
        </div>

        <div className="mt-12 text-center">
          <p className="text-sm text-muted-foreground">
            项目基于 React + Node.js + OpenAI API 构建
          </p>
        </div>
      </div>
    </div>
  );
}