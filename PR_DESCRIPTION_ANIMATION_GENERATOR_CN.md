# 功能新增：AI HTML 动画生成器

## 概述

实现了一个基于智谱 GLM 大模型的 HTML 动画生成工具。用户用自然语言描述想要的动画效果（如"旋转的彩色立方体，背景渐变，带粒子效果"），系统调用 GLM-4-flash 生成单文件 HTML（含内联 CSS/JS），在 iframe 沙箱中即时预览，并保存生成记录供后续查看。

对应考题方向：**AI Agent 方向 - AI HTML 动画生成（中级）**。

## 文件结构

```
template/app/
├── simple-server.cjs       # 后端：新增 3 个动画相关端点
├── animation.html          # 前端：动画生成器单页应用（新增）
├── animations.json         # 数据存储（运行时自动生成）
├── simple-index.html       # 提示词优化器（已有，未改动）
└── .env                    # GLM_API_KEY
```

## 主要变更

### 1. 后端（`simple-server.cjs`）

新增内容（与现有 prompt 优化器并存，互不影响）：

**数据存储层**
- `ANIMATIONS_FILE` 常量：指向 `animations.json`
- `readAnimations()`：读取所有记录，文件不存在返回空数组
- `writeAnimations(records)`：同步写入 JSON 文件

**业务逻辑**
- `generateAnimation(prompt)`：构造 GLM 请求 → 调用 `callGLMAPI` → 清理 markdown 包裹 → 组装记录 → 写入文件 → 返回记录

**API 端点**
| 方法 | 路径 | 作用 |
|------|------|------|
| `POST` | `/api/generate-animation` | 接收 `{prompt}`，生成动画并保存，返回完整记录 |
| `GET` | `/api/animations` | 返回历史列表（不含 code 字段，减少传输） |
| `GET` | `/api/animations/:id` | 返回单条完整记录（含 code） |

### 2. 前端（`animation.html`）

单文件 React 18 应用（CDN 引入，与 `simple-index.html` 风格一致）：

- **左栏**：prompt 输入框 + 生成按钮 + 历史记录列表
- **右栏**：动画预览（iframe）+ 代码切换 + 复制 + 新窗口打开
- 通过 `fetch` 调用后端三个端点

### 3. AI 集成

- 模型：`glm-4-flash`
- `temperature: 0.7`（需要一定创造性）
- `max_tokens: 4000`（HTML 动画代码较长）
- `tool_choice: "none"`（关闭函数调用）
- 系统提示词硬性约束："仅输出一段完整可运行的 HTML 代码...禁止任何解释文字、markdown 代码块标记、反引号，多一个字就会程序崩溃"

## 响应数据契约

### 生成动画
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "prompt": "用户输入",
    "code": "<!DOCTYPE html>...",
    "createdAt": "2026-07-13T08:00:00.000Z"
  }
}
```

### 历史列表
```json
{
  "success": true,
  "data": [
    { "id": "...", "prompt": "...", "createdAt": "..." }
  ]
}
```
> 列表不返回 `code` 字段，避免数据量过大。

## 技术设计决策

### 1. 存储：JSON 文件而非数据库

| 维度 | JSON 文件（采用） | SQLite |
|------|----------------|--------|
| 启动成本 | 零依赖 | 需 `better-sqlite3` |
| 演示场景 | 够用 | 过重 |
| 并发写 | 同步写够用（单机演示） | 更优 |
| 持久化 | 重启不丢 | 同 |

权衡：演示场景下 JSON 文件最简，未来可平滑迁移到 SQLite。

### 2. 预览：iframe sandbox 而非 innerHTML

```html
<iframe sandbox="allow-scripts" srcDoc={code} />
```

- `sandbox="allow-scripts"`：允许 JS 执行，但禁止访问父页面 DOM、cookie、localStorage
- `srcDoc`：直接注入 HTML 字符串，无需额外请求
- **不设 `allow-same-origin`**：防止生成的代码访问父应用

权衡：GLM 生成的代码可能不完美，iframe 沙箱是必要的安全边界。

### 3. 历史列表不返回 code

`GET /api/animations` 只返回 `{id, prompt, createdAt}`，详情接口才返回完整 `code`。避免列表接口传输大量代码字符串。

### 4. GLM 输出清理

GLM 偶尔会包裹 markdown 代码块（`` ```html ... ``` ``）。后端做了清理：
```javascript
if (code.startsWith('```')) {
  code = code.replace(/^```(?:html)?\s*/i, '').replace(/```\s*$/, '');
}
```

如果输出不含 `<html>` 或 `<!DOCTYPE>`，自动包裹完整 HTML 骨架。

### 5. 复用现有 `callGLMAPI` 函数

与 prompt 优化器共用 `callGLMAPI(postData)` 封装，避免重复代码。该函数返回 `message.content`（模型生成的字符串），调用方自行解析。

## 安全考虑

1. **iframe 沙箱**：生成的 HTML 在沙箱中执行，无法影响父应用
2. **API 密钥**：`GLM_API_KEY` 仅在后端，前端不接触
3. **输入校验**：空 prompt 返回 400
4. **文件写入**：使用 `fs.writeFileSync` 同步写，避免并发问题（演示场景足够）
5. **未实现**（生产环境需补）：
   - 速率限制（防滥用 GLM 配额）
   - 用户认证
   - 生成内容审核（GLM 可能生成恶意代码）

## 测试方法

### 手动验证流程
1. 启动后端：`node simple-server.cjs`
2. 浏览器访问 `http://localhost:3003/animation.html`
3. 输入"一个旋转的彩色立方体，背景渐变"，点击生成
4. 验证右侧 iframe 中出现旋转动画
5. 切换"查看代码"确认 HTML 代码完整
6. 点击"复制代码"验证剪贴板
7. 点击"新窗口打开"验证独立窗口可运行
8. 刷新页面，验证历史记录列表显示
9. 点击历史记录项，验证详情加载

### 边界情况测试
- 空输入 → 提示"请输入动画描述"
- 超长 prompt（>1000 字符）→ GLM 应正常处理
- 重复点击生成 → 每次生成新记录
- 生成失败（断网/key 错误）→ 前端显示错误信息

## 已知限制

1. **无认证**：任何人可调用接口生成动画（消耗 GLM 配额）
2. **无速率限制**：可被滥用
3. **无审核**：GLM 可能生成不当内容
4. **生成质量**：`glm-4-flash` 是免费档位，复杂动画可能生成失败或效果一般
5. **单文件存储**：`animations.json` 无限增长，生产环境需加清理或换数据库
6. **无编辑能力**：只能生成新动画，不能修改已有记录

## 未来开发计划

### 短期
- 加 `express-rate-limit` 限制每 IP 每分钟生成次数
- 加删除记录端点（`DELETE /api/animations/:id`）
- 加分页（`GET /api/animations?page=1&size=20`）

### 中期
- 迁移到 SQLite 持久化
- 加用户认证，按用户隔离记录
- 接入更强的模型（GLM-4、GPT-4）对比生成质量
- 支持代码编辑后重新预览

### 长期
- 动画转视频（对应考题高级方向）
- 模板库（保存优秀生成结果供复用）
- 批量生成与对比

## 设计取舍总结

| 决策 | 选择 | 理由 |
|------|------|------|
| 架构 | 极简单 HTML + Express | 与现有 prompt 优化器一致，面试演示易读 |
| 存储 | JSON 文件 | 零依赖，演示足够 |
| 预览 | iframe sandbox | 安全边界必要 |
| 模型 | GLM-4-flash | 免费、国内直连 |
| 列表接口 | 不含 code | 减少传输量 |
| 清理 | 去 markdown 包裹 | GLM 偶尔不守约束 |

## 总结

AI HTML 动画生成器以最小可行形态实现了"自然语言 → 可预览动画 → 持久化记录"的完整闭环。核心难点在于：

1. **约束 GLM 输出格式**：通过系统提示词 + 后端清理双保险，保证拿到纯 HTML
2. **安全预览**：iframe sandbox 隔离不可信代码
3. **数据持久化**：JSON 文件存储，重启不丢

代码刻意保持精简（后端约 100 行新增，前端单文件），便于面试场景逐行讲解。
