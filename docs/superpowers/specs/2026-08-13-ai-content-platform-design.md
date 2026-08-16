# AI 内容生成平台 - 架构设计文档

**日期**：2026-08-13  
**状态**：已批准  
**版本**：1.0

## 1. 需求概述

### 1.1 背景
为 open-saas-interview 项目添加三个 AI 功能，展示全栈开发能力和工程化实践。

### 1.2 目标
- **Prompt 优化器**：智能优化用户输入的 prompt，提供评分对比和改进建议
- **HTML 动画生成**：基于 prompt 生成可预览的 HTML 动画
- **HTML 动画转视频**：将 HTML 动画转换为 MP4/WebM 视频

### 1.3 成功标准
- 三个功能都达到**生产级质量**
- 完善的错误处理和边界情况处理
- 与现有 credits 系统集成
- 良好的用户体验和 UI/UX
- 完整的测试覆盖

### 1.4 约束
- 技术栈：Wasp + React + Node.js（保持原项目技术栈）
- 数据库：PostgreSQL + Prisma
- AI：OpenAI SDK（GPT-3.5-turbo）
- 视频转码：FFmpeg
- 文件存储：S3 兼容存储

---

## 2. 设计方案

### 2.1 方案选择

**选择方案 A：模块化独立设计**

**理由**：
1. 符合现有项目结构（每个功能独立模块）
2. 清晰的模块边界，易于测试和维护
3. 降低风险（一个功能问题不影响其他）
4. 展示模块化设计能力

**借鉴方案 B 的优点**：
- 共享类型定义和工具函数
- 统一的错误处理模式
- 统一的 UI 组件风格

### 2.2 架构概览

```
src/
├── ai-content/
│   ├── prompt-optimizer/          # Prompt 优化器模块
│   │   ├── prompt-optimizer.wasp.ts
│   │   ├── operations.ts          # 核心操作
│   │   ├── scoring.ts             # 评分算法
│   │   └── PromptOptimizerPage.tsx
│   │
│   ├── animation-generator/       # HTML 动画生成模块
│   │   ├── animation-generator.wasp.ts
│   │   ├── operations.ts          # 核心操作
│   │   ├── validation.ts          # 安全检查
│   │   └── AnimationGeneratorPage.tsx
│   │
│   ├── video-converter/           # 视频转换模块
│   │   ├── video-converter.wasp.ts
│   │   ├── operations.ts          # 核心操作
│   │   ├── workers.ts             # FFmpeg 任务
│   │   └── VideoConverterPage.tsx
│   │
│   └── shared/                    # 共享资源
│       ├── types.ts               # 类型定义
│       ├── utils.ts               # 工具函数
│       ├── constants.ts           # 常量
│       └── env.ts                 # 环境配置
```

---

## 3. 技术细节

### 3.1 数据库设计

#### 3.1.1 PromptOptimization 模型

```prisma
model PromptOptimization {
  id              String   @id @default(uuid())
  userId          String
  user            User     @relation(fields: [userId], references: [id])
  originalPrompt  String   @db.Text
  optimizedPrompt String   @db.Text
  scoreBefore     Int      // 0-100
  scoreAfter      Int      // 0-100
  suggestions     Json     // 优化建议数组
  iterations      Int      // 优化轮数
  createdAt       DateTime @default(now())
}
```

**用途**：存储 prompt 优化记录，支持历史查询。

#### 3.1.2 HtmlAnimation 模型

```prisma
model HtmlAnimation {
  id              String   @id @default(uuid())
  userId          String
  user            User     @relation(fields: [userId], references: [id])
  prompt          String   @db.Text
  optimizationId  String?  // 可选的优化记录 ID
  htmlCode        String   @db.Text
  title           String
  status          String   @default("completed") // completed, failed
  errorMessage    String?  @db.Text
  createdAt       DateTime @default(now())
  
  // 关联
  videoTasks      AnimationToVideoTask[]
}
```

**用途**：存储生成的 HTML 动画代码和元数据。

#### 3.1.3 AnimationToVideoTask 模型

```prisma
model AnimationToVideoTask {
  id              String    @id @default(uuid())
  userId          String
  user            User      @relation(fields: [userId], references: [id])
  animationId     String
  animation       HtmlAnimation @relation(fields: [animationId], references: [id])
  status          String    @default("pending") // pending, processing, completed, failed
  videoUrl        String?
  videoFormat     String    // mp4, webm
  resolution      String    // 720p, 1080p
  fps             Int       @default(30)
  duration        Int       // 秒
  errorMessage    String?   @db.Text
  retryCount      Int       @default(0)
  maxRetries      Int       @default(3)
  startedAt       DateTime?
  completedAt     DateTime?
  createdAt       DateTime  @default(now())
}
```

**用途**：异步视频转换任务，支持状态追踪和重试。

#### 3.1.4 AIOperationLog 模型

```prisma
model AIOperationLog {
  id              String   @id @default(uuid())
  userId          String
  user            User     @relation(fields: [userId], references: [id])
  operation       String   // prompt_optimize, animation_generate, video_convert
  status          String   // success, failed
  creditsUsed     Int      @default(0)
  duration        Int      // 毫秒
  errorMessage    String?  @db.Text
  metadata        Json     // 额外信息
  createdAt       DateTime @default(now())
}
```

**用途**：审计日志，记录所有 AI 操作，用于成本控制和故障排查。

#### 3.1.5 User 模型扩展

```prisma
model User {
  // ... 现有字段
  
  // 新增关联
  promptOptimizations     PromptOptimization[]
  htmlAnimations          HtmlAnimation[]
  animationToVideoTasks   AnimationToVideoTask[]
  aiOperationLogs         AIOperationLog[]
}
```

### 3.2 API 设计

#### 3.2.1 Prompt 优化器 API

```typescript
// operations.ts

// 优化 prompt（action）
export const optimizePrompt: Actions<OptimizePromptInput, PromptOptimization> = 
  async (args, context) => {
    // 1. 验证输入
    // 2. 检查 credits
    // 3. 迭代优化（最多 3 轮）
    // 4. 保存结果
    // 5. 扣减 credits
    // 6. 记录日志
  };

// 获取优化历史（query）
export const getPromptOptimizations: Queries<void, PromptOptimization[]> = 
  async (args, context) => {
    // 返回当前用户的所有优化记录
  };

// 删除优化记录（action）
export const deletePromptOptimization: Actions<{ id: string }, void> = 
  async (args, context) => {
    // 删除指定的优化记录
  };
```

#### 3.2.2 HTML 动画生成 API

```typescript
// operations.ts

// 生成动画（action）
export const generateHtmlAnimation: Actions<GenerateAnimationInput, HtmlAnimation> = 
  async (args, context) => {
    // 1. 验证输入
    // 2. 安全检查（危险代码检测）
    // 3. 调用 OpenAI 生成
    // 4. 验证生成的代码
    // 5. 保存结果
    // 6. 扣减 credits
    // 7. 记录日志
  };

// 获取动画列表（query）
export const getHtmlAnimations: Queries<void, HtmlAnimation[]> = 
  async (args, context) => {
    // 返回当前用户的所有动画
  };

// 删除动画（action）
export const deleteHtmlAnimation: Actions<{ id: string }, void> = 
  async (args, context) => {
    // 删除动画及其关联的视频任务
  };
```

#### 3.2.3 视频转换 API

```typescript
// operations.ts

// 创建转换任务（action）
export const createVideoConversionTask: Actions<CreateVideoTaskInput, AnimationToVideoTask> = 
  async (args, context) => {
    // 1. 验证输入
    // 2. 检查并发限制
    // 3. 创建任务记录
    // 4. 触发异步转换
    // 5. 扣减 credits
    // 6. 记录日志
  };

// 获取任务状态（query）
export const getVideoTaskStatus: Queries<{ taskId: string }, AnimationToVideoTask> = 
  async (args, context) => {
    // 返回任务当前状态
  };

// 获取任务列表（query）
export const getVideoTasks: Queries<void, AnimationToVideoTask[]> = 
  async (args, context) => {
    // 返回当前用户的所有视频任务
  };

// 取消任务（action）
export const cancelVideoTask: Actions<{ taskId: string }, void> = 
  async (args, context) => {
    // 取消 pending 或 processing 的任务
  };
```

### 3.3 核心算法

#### 3.3.1 Prompt 评分算法

```typescript
// scoring.ts

export interface PromptScore {
  length: number;        // 长度是否适中 (0-100)
  clarity: number;       // 清晰度 (0-100)
  specificity: number;   // 具体性 (0-100)
  structure: number;     // 结构化程度 (0-100)
  creativity: number;    // 创意性 (0-100)
  overall: number;       // 加权总分
}

export function calculatePromptScore(prompt: string): PromptScore {
  const length = scoreLength(prompt);
  const clarity = scoreClarity(prompt);
  const specificity = scoreSpecificity(prompt);
  const structure = scoreStructure(prompt);
  const creativity = scoreCreativity(prompt);
  
  // 加权平均
  const overall = Math.round(
    length * 0.15 +
    clarity * 0.25 +
    specificity * 0.25 +
    structure * 0.20 +
    creativity * 0.15
  );
  
  return { length, clarity, specificity, structure, creativity, overall };
}

// 长度评分：50-500 字符最佳
function scoreLength(prompt: string): number {
  const len = prompt.length;
  if (len < 20) return 30;
  if (len < 50) return 60;
  if (len <= 500) return 100;
  if (len <= 1000) return 80;
  return 60;
}

// 清晰度评分：检查是否有模糊词汇
function scoreClarity(prompt: string): number {
  const vagueWords = ['some', 'thing', 'good', 'nice', 'better'];
  const vagueCount = vagueWords.filter(word => 
    prompt.toLowerCase().includes(word)
  ).length;
  
  return Math.max(0, 100 - vagueCount * 15);
}

// 具体性评分：检查是否有具体细节
function scoreSpecificity(prompt: string): number {
  const hasNumbers = /\d+/.test(prompt);
  const hasColors = /red|blue|green|#{3,6}/i.test(prompt);
  const hasSizes = /\d+(px|%|rem|em)/i.test(prompt);
  const hasTime = /\d+(s|ms|seconds|milliseconds)/i.test(prompt);
  
  let score = 50;
  if (hasNumbers) score += 15;
  if (hasColors) score += 15;
  if (hasSizes) score += 10;
  if (hasTime) score += 10;
  
  return Math.min(100, score);
}

// 结构化评分：检查是否有分段、列表等
function scoreStructure(prompt: string): number {
  const hasLineBreaks = prompt.includes('\n');
  const hasBullets = /[-*•]/.test(prompt);
  const hasNumbers = /\d+\./.test(prompt);
  
  let score = 50;
  if (hasLineBreaks) score += 20;
  if (hasBullets) score += 15;
  if (hasNumbers) score += 15;
  
  return Math.min(100, score);
}

// 创意性评分：检查是否有独特词汇
function scoreCreativity(prompt: string): number {
  const creativeWords = ['unique', 'innovative', 'creative', 'dynamic', 'interactive'];
  const creativeCount = creativeWords.filter(word => 
    prompt.toLowerCase().includes(word)
  ).length;
  
  return Math.min(100, 50 + creativeCount * 20);
}
```

#### 3.3.2 迭代优化算法

```typescript
// operations.ts

async function iterativeOptimize(
  prompt: string, 
  maxIterations: number = 3
): Promise<{ optimized: string; score: number; iterations: number }> {
  let current = prompt;
  let score = calculatePromptScore(current).overall;
  let iterations = 0;
  
  while (score < 80 && iterations < maxIterations) {
    // 获取优化建议
    const suggestions = await getOptimizationSuggestions(current);
    
    // 应用建议生成新版本
    current = await applySuggestions(current, suggestions);
    
    // 重新评分
    score = calculatePromptScore(current).overall;
    iterations++;
  }
  
  return { optimized: current, score, iterations };
}

async function getOptimizationSuggestions(prompt: string): Promise<string[]> {
  const response = await openAi.chat.completions.create({
    model: 'gpt-3.5-turbo',
    messages: [
      {
        role: 'system',
        content: 'You are a prompt engineering expert. Analyze the given prompt and suggest 3 specific improvements.'
      },
      {
        role: 'user',
        content: `Prompt: "${prompt}"\n\nPlease suggest 3 specific improvements to make this prompt clearer, more specific, and more effective.`
      }
    ],
    temperature: 0.7,
  });
  
  const suggestions = response.choices[0].message.content
    ?.split('\n')
    .filter(line => line.trim())
    .slice(0, 3) || [];
  
  return suggestions;
}

async function applySuggestions(prompt: string, suggestions: string[]): Promise<string> {
  const response = await openAi.chat.completions.create({
    model: 'gpt-3.5-turbo',
    messages: [
      {
        role: 'system',
        content: 'You are a prompt engineering expert. Improve the given prompt based on the suggestions.'
      },
      {
        role: 'user',
        content: `Original prompt: "${prompt}"\n\nSuggestions:\n${suggestions.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nPlease provide an improved version of the prompt.`
      }
    ],
    temperature: 0.7,
  });
  
  return response.choices[0].message.content || prompt;
}
```

#### 3.3.3 安全检查算法

```typescript
// validation.ts

export interface ValidationResult {
  safe: boolean;
  issues: string[];
}

export function validateHtmlCode(html: string): ValidationResult {
  const dangerousPatterns = [
    { pattern: /document\.cookie/i, issue: '访问 document.cookie' },
    { pattern: /localStorage/i, issue: '访问 localStorage' },
    { pattern: /sessionStorage/i, issue: '访问 sessionStorage' },
    { pattern: /fetch\s*\(/i, issue: '使用 fetch API' },
    { pattern: /XMLHttpRequest/i, issue: '使用 XMLHttpRequest' },
    { pattern: /eval\s*\(/i, issue: '使用 eval()' },
    { pattern: /Function\s*\(/i, issue: '使用 Function constructor' },
    { pattern: /setTimeout\s*\([^,]*,/i, issue: '使用 setTimeout with string' },
    { pattern: /setInterval\s*\([^,]*,/i, issue: '使用 setInterval with string' },
    { pattern: /window\.location/i, issue: '访问 window.location' },
    { pattern: /document\.write/i, issue: '使用 document.write' },
  ];
  
  const issues: string[] = [];
  
  for (const { pattern, issue } of dangerousPatterns) {
    if (pattern.test(html)) {
      issues.push(`发现危险代码: ${issue}`);
    }
  }
  
  // 检查文件大小
  if (html.length > 50 * 1024) {
    issues.push('HTML 代码过大（超过 50KB）');
  }
  
  // 检查基本结构
  if (!html.includes('<!DOCTYPE html>') && !html.includes('<html')) {
    issues.push('缺少 HTML 基本结构');
  }
  
  return {
    safe: issues.length === 0,
    issues,
  };
}
```

### 3.4 边界处理

#### 3.4.1 Prompt 优化器边界

| 边界场景 | 处理方式 |
|---------|---------|
| 空 prompt | Zod 验证，返回 400 |
| 超长 prompt（>10000 字符） | 截断并警告，或返回 400 |
| OpenAI 调用失败 | 重试 3 次，失败后返回 500 |
| 评分低于 50 | 提供详细改进建议 |
| 优化后评分更低 | 保留原始版本，返回提示 |
| Credits 不足 | 返回 402，前端显示升级提示 |

#### 3.4.2 HTML 动画生成边界

| 边界场景 | 处理方式 |
|---------|---------|
| 危险代码检测 | 返回警告，拒绝生成 |
| OpenAI 返回无效 HTML | 验证失败，返回错误 |
| 生成超时（>30 秒） | 取消请求，返回超时错误 |
| 并发限制（每用户 3 个） | 返回 429 Too Many Requests |
| 文件大小超限 | 压缩或拒绝 |

#### 3.4.3 视频转换边界

| 边界场景 | 处理方式 |
|---------|---------|
| FFmpeg 安装检查 | 启动时验证，缺失则禁用功能 |
| 转换失败 | 指数退避重试（最多 3 次） |
| 转换超时（>5 分钟） | 标记失败，记录错误 |
| 磁盘空间不足 | 监控磁盘使用，超阈值告警 |
| 并发任务过多 | 队列等待，限制并发数 |
| 文件清理 | 24 小时后自动删除临时文件 |

### 3.5 性能考虑

#### 3.5.1 缓存策略

```typescript
// 缓存相同 prompt 的优化结果
const promptCache = new Map<string, {
  optimized: string;
  score: number;
  timestamp: number;
}>();

const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 小时

async function getCachedOptimization(prompt: string) {
  const cached = promptCache.get(prompt);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached;
  }
  return null;
}

async function cacheOptimization(prompt: string, result: any) {
  promptCache.set(prompt, {
    ...result,
    timestamp: Date.now(),
  });
}
```

#### 3.5.2 并发控制

```typescript
// 每用户最多 3 个并发视频转换任务
async function checkConcurrencyLimit(userId: string): Promise<boolean> {
  const activeTasks = await prisma.animationToVideoTask.count({
    where: {
      userId,
      status: { in: ['pending', 'processing'] },
    },
  });
  
  return activeTasks < 3;
}
```

#### 3.5.3 异步任务队列

```typescript
// workers.ts - 使用 Wasp Job 系统
export const convertVideoJob: ConvertVideoJob<{ taskId: string }, void> = 
  async ({ taskId }, context) => {
    const task = await context.entities.AnimationToVideoTask.findUnique({
      where: { id: taskId },
    });
    
    if (!task || task.status === 'completed') return;
    
    try {
      // 更新状态为 processing
      await context.entities.AnimationToVideoTask.update({
        where: { id: taskId },
        data: { status: 'processing', startedAt: new Date() },
      });
      
      // 获取动画 HTML
      const animation = await context.entities.HtmlAnimation.findUnique({
        where: { id: task.animationId },
      });
      
      // 使用 Puppeteer 截图序列
      const frames = await captureFrames(animation.htmlCode, {
        fps: task.fps,
        duration: task.duration,
        resolution: task.resolution,
      });
      
      // 使用 FFmpeg 合成视频
      const videoPath = await convertWithFFmpeg(frames, {
        format: task.videoFormat,
        fps: task.fps,
        resolution: task.resolution,
      });
      
      // 上传到 S3
      const videoUrl = await uploadToS3(videoPath);
      
      // 更新任务状态
      await context.entities.AnimationToVideoTask.update({
        where: { id: taskId },
        data: {
          status: 'completed',
          videoUrl,
          completedAt: new Date(),
        },
      });
      
    } catch (error) {
      // 重试逻辑
      if (task.retryCount < task.maxRetries) {
        await context.entities.AnimationToVideoTask.update({
          where: { id: taskId },
          data: {
            retryCount: { increment: 1 },
            status: 'pending',
            errorMessage: error.message,
          },
        });
        
        // 重新加入队列（延迟执行）
        // ...
      } else {
        await context.entities.AnimationToVideoTask.update({
          where: { id: taskId },
          data: {
            status: 'failed',
            errorMessage: error.message,
            completedAt: new Date(),
          },
        });
      }
      
      // 记录错误日志
      await context.entities.Logs.create({
        data: {
          message: `Video conversion failed: ${error.message}`,
          level: 'error',
        },
      });
    }
  };
```

### 3.6 安全考虑

#### 3.6.1 XSS 防护

- HTML 预览使用 iframe sandbox
- 代码审查检测危险模式
- 禁止访问父页面资源

#### 3.6.2 输入验证

- 所有输入使用 Zod schema 验证
- 限制输入长度和格式
- 过滤特殊字符

#### 3.6.3 认证和授权

- 所有操作检查 `context.user`
- 用户只能访问自己的数据
- Admin 操作需要额外权限

#### 3.6.4 成本控制

- 集成 credits 系统
- 记录所有 AI 操作日志
- 设置每日配额限制

### 3.7 测试策略

#### 3.7.1 单元测试

```typescript
// scoring.test.ts
describe('calculatePromptScore', () => {
  it('should give high score for well-structured prompts', () => {
    const prompt = `Create a red button with:\n- Width: 200px\n- Height: 50px\n- Rounded corners`;
    const score = calculatePromptScore(prompt);
    expect(score.overall).toBeGreaterThan(80);
  });
  
  it('should give low score for vague prompts', () => {
    const prompt = 'Make something good';
    const score = calculatePromptScore(prompt);
    expect(score.overall).toBeLessThan(50);
  });
});
```

#### 3.7.2 集成测试

- 测试完整的优化流程
- 测试动画生成和预览
- 测试视频转换任务

#### 3.7.3 E2E 测试

- 使用 Playwright 测试用户流程
- 测试并发场景
- 测试错误恢复

---

## 4. 实施计划

### Phase 1: 基础设施（Day 1 上午）
- [ ] 创建数据库模型和迁移
- [ ] 设置共享类型和工具
- [ ] 统一错误处理模式
- [ ] 基础 UI 组件

### Phase 2: Prompt 优化器（Day 1 下午）
- [ ] 实现评分算法
- [ ] 实现迭代优化逻辑
- [ ] 前端对比展示 UI
- [ ] 历史记录列表
- [ ] 与 credits 系统集成

### Phase 3: HTML 动画生成（Day 2）
- [ ] 实现 OpenAI function calling
- [ ] 安全沙箱和代码审查
- [ ] 预览组件
- [ ] 历史记录管理
- [ ] 与 Prompt 优化器集成

### Phase 4: HTML 动画转视频（Day 3）
- [ ] FFmpeg 集成
- [ ] 异步任务队列
- [ ] 进度追踪
- [ ] 失败重试机制
- [ ] 文件存储和清理

### Phase 5: 完善与测试（Day 4）
- [ ] 统一仪表板
- [ ] 性能优化
- [ ] 错误处理完善
- [ ] QA 测试
- [ ] 文档编写

---

## 5. 附录

### 5.1 技术栈

- **后端**：Node.js + Wasp + Express
- **前端**：React 19 + TypeScript
- **数据库**：PostgreSQL + Prisma
- **AI**：OpenAI SDK (GPT-3.5-turbo)
- **视频**：FFmpeg + Puppeteer
- **存储**：AWS S3
- **样式**：Tailwind CSS + ShadCN UI

### 5.2 参考资料

- [OpenAI Function Calling](https://platform.openai.com/docs/guides/function-calling)
- [Wasp Jobs Documentation](https://wasp.sh/docs/advanced/jobs)
- [Prisma Documentation](https://www.prisma.io/docs)
- [FFmpeg Documentation](https://ffmpeg.org/documentation.html)

### 5.3 风险与缓解

| 风险 | 影响 | 缓解措施 |
|------|------|---------|
| OpenAI API 限制 | 功能不可用 | 重试机制、降级方案 |
| FFmpeg 性能 | 转换慢 | 异步处理、进度反馈 |
| 存储成本 | 费用增加 | 自动清理、生命周期管理 |
| 安全风险 | 数据泄露 | 代码审查、沙箱隔离 |

---

**文档版本**：1.0  
**最后更新**：2026-08-13  
**状态**：✅ 已批准
