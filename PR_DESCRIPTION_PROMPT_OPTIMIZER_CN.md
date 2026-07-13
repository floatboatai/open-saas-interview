# 功能新增：提示词优化器

## 概述

实现了一个基于智谱 GLM 大模型的智能提示词优化工具，帮助用户改进 AI 提示词质量。用户输入简短模糊的提示词后，系统会自动评分、按五要素结构（角色定位 / 核心任务 / 目标受众 / 细节约束 / 输出要求）生成优化后的提示词，并展示优化前后的评分对比与改进说明。

## 实际文件结构

```
template/app/
├── simple-server.cjs       # Express 后端服务器（CommonJS，端口 3003）
├── simple-index.html       # 前端单文件应用（React 18 + Babel + Tailwind，均通过 CDN 引入）
└── .env                    # 环境变量（GLM_API_KEY）
```

> 注：本项目刻意采用"单 HTML + 单 JS 服务端"的极简结构，便于面试演示和源码阅读，未使用 Wasp 框架原有的 TypeScript / Vite 构建链。

## 主要变更

### 1. 后端实现（`simple-server.cjs`）
- Express API 服务器，监听端口 `3003`
- 静态文件托管当前目录（`app.use(express.static('.'))`）
- 两个端点：
  - `POST /api/optimize-prompt` — 接收 `{ originalPrompt }`，返回 `{ success: true, data: {...} }`
  - `GET /api/health` — 健康检查
- 核心函数：
  - `optimizePrompt(originalPrompt)` — 业务主流程，并行调用评分 + 优化两个 GLM 请求
  - `callGLMAPI(postData)` — 封装对 `open.bigmodel.cn/api/paas/v4/chat/completions` 的 HTTPS 调用，提取 `choices[0].message.content` 返回
  - `extractScore(content)` — 从评分响应中解析 `{"score": N}`

### 2. 前端实现（`simple-index.html`）
- 单文件 React 18 应用（通过 `unpkg` CDN 引入 `react`、`react-dom`、`@babel/standalone`）
- Tailwind CSS 通过 `cdn.tailwindcss.com` 引入
- 组件 `PromptOptimizer`：
  - 左栏：输入框 + 优化按钮 + 原始提示词卡片（带评分）
  - 右栏：优化后提示词卡片 + 优化说明列表 + 评分对比
- 通过 `fetch('http://localhost:3003/api/optimize-prompt')` 调用后端
- 响应数据从 `data.data` 中提取（后端包裹了一层 `{success, data}`）

### 3. AI 集成（智谱 GLM）
- 模型：`glm-4-flash`
- 两个并行请求：
  - **评分请求**：`temperature: 0.1`，`max_tokens: 1200`，要求返回 `{"score": N}`
  - **优化请求**：`temperature: 0.7`，`max_tokens: 1200`，`tool_choice: "none"`，要求返回包含 5 字段的 JSON
- 优化请求的系统提示词硬性约束 GLM 只输出单一纯净 JSON，包含：
  - `originScore` — 原始评分（30-60）
  - `optimizedPrompt` — 优化后提示词（五要素结构）
  - `newScore` — 优化后评分（85-95）
  - `improveReason` — 改进原因数组
  - `defect` — 原提示词缺陷数组

### 4. 响应数据契约

后端最终返回给前端的结构：
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "createdAt": "ISO 字符串",
    "originalPrompt": "用户原始输入",
    "optimizedPrompt": "【角色定位】...【核心任务】...【目标受众】...【细节约束】...【输出要求】...",
    "originalScore": 30,
    "optimizedScore": 95,
    "improvements": ["补充了执行者角色", "细化产出物细节", ...]
  }
}
```

字段映射：后端把 GLM 返回的 `originScore` / `newScore` / `improveReason` 映射为对外的 `originalScore` / `optimizedScore` / `improvements`。

## 技术设计决策

### 1. 为什么用 GLM-4-flash 而不是 OpenAI？
- 国内网络可直连，无需代理
- `glm-4-flash` 为免费档位，零成本演示
- 中文场景下生成质量足够

### 2. 为什么用单 HTML + CDN 而不是 Vite + TypeScript？
- 面试演示场景下，单文件即可打开阅读全部前端代码
- 无需构建步骤，`node simple-server.cjs` 即可运行
- 适合快速原型和教学讲解

### 3. 并行调用评分与优化
```javascript
const [scoreResponse, optimizationResponse] = await Promise.all([
  callGLMAPI(scoringData),    // temp 0.1，求稳定
  callGLMAPI(optimizationData) // temp 0.7，求创造性
]);
```
- 用 `Promise.all` 把两个独立请求合并，总耗时 ≈ 较慢的那个
- 评分任务对一致性敏感 → 低温
- 优化任务需要改写发挥 → 较高温

### 4. 严格 JSON 输出约束
系统提示词中反复强调"仅输出单一纯净 JSON，多一个字就会程序崩溃"，并要求 `tool_choice: "none"` 关闭函数调用，避免 GLM 误触发工具协议。后端解析时先 `JSON.parse`，失败则用正则兜底提取 `{...}` 片段。

## 关键 Bug 修复记录

开发过程中踩过三个坑，值得在 PR 中记录：

1. **`callGLMAPI` 无条件返回默认值**：原代码在 `JSON.parse` 成功后，仍顺序执行到一段"使用默认值作为响应"的 `resolve(...)` 并 `return`，导致真实 GLM 响应被丢弃。修复方式：把默认值分支改为只在所有解析路径都失败时才走，且整体改为线性早返回结构。

2. **双引号被替换成智能引号**：曾有一行 `content.replace(/"/g, '"')` 把 ASCII 双引号替换成中文智能引号，破坏了 JSON 结构，导致 `JSON.parse` 永远失败。修复方式：删除该替换，直接从 content 中截取 `{` 到 `}` 的子串再解析。

3. **前后端字段路径不一致**：后端返回 `{success, data: {...}}`，但前端一度直接读 `data.optimizedPrompt`，导致始终 undefined。修复方式：前端先取 `data.data` 再读字段。

## 测试方法

### 手动验证流程
1. 在 `template/app/` 下配置 `.env`（写入 `GLM_API_KEY=...`）
2. 启动后端：`node simple-server.cjs`
3. 浏览器访问 `http://localhost:3003/simple-index.html`
4. 输入"帮我创建一个关于植物的网站"，点击"优化提示词"
5. 验证右侧出现：优化后提示词（五要素结构）、评分对比、优化说明

### 控制台日志检查点
- `GLM API Status Code: 200`
- `提取到message.content: {...}`
- `成功提取优化数据: {optimizedPrompt, improvements, newScore, originalScore}`

## 已知限制

1. **无持久化**：不保存优化历史，每次请求独立
2. **无认证**：任何人可调用接口
3. **无速率限制**：生产环境需自行加中间件
4. **GLM 主观性**：同一输入多次调用，评分和优化结果会有波动
5. **单模型**：仅接入 GLM，未做 provider 抽象

## 未来开发计划

### 短期
- 加 SQLite 持久化优化历史
- 加 Winston / Pino 日志中间件
- 加 `express-rate-limit` 防滥用

### 中期
- 抽象 AI provider 层，支持切换 GLM / OpenAI / Claude
- 增加提示词模板库
- 加用户认证（JWT）

### 长期
- 批量优化 API
- 使用统计仪表板
- 浏览器扩展形态

## 总结

提示词优化器以最小可行的形态（单 HTML + 单 CJS 服务 + GLM 接入）实现了完整闭环：用户输入 → 并行评分/优化 → 五要素结构化输出 → 前端对比展示。代码刻意保持精简，便于面试场景下逐行讲解每个设计决策。
