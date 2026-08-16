# AI 内容平台 - API 切换补充说明

**日期**：2026-08-13  
**状态**：已批准  
**关联文档**：`docs/superpowers/specs/2026-08-13-ai-content-platform-design.md`

## 变更说明

从 **OpenAI API** 切换到 **Anthropic Claude API**。

## 技术栈调整

| 组件 | 原方案 (OpenAI) | 新方案 (Claude) |
|------|----------------|----------------|
| **SDK** | `openai` | `@anthropic-ai/sdk` |
| **模型** | `gpt-3.5-turbo` | `claude-3-5-sonnet-20241022` |
| **环境变量** | `OPENAI_API_KEY` | `ANTHROPIC_API_KEY` |
| **Tool 调用** | Function calling | Tool use |
| **最大 token** | 4096 | 8192 |
| **上下文窗口** | 16K | 200K |

## 代码示例对比

### OpenAI (原方案)

```typescript
import OpenAI from 'openai';

const openai = new OpenAI({ apiKey: env.OPENAI_API_KEY });

const completion = await openai.chat.completions.create({
  model: 'gpt-3.5-turbo',
  messages: [
    { role: 'system', content: 'You are a helpful assistant.' },
    { role: 'user', content: prompt },
  ],
  tools: [{
    type: 'function',
    function: {
      name: 'generate_html',
      parameters: {
        type: 'object',
        properties: {
          html: { type: 'string' },
        },
      },
    },
  }],
  tool_choice: { type: 'function', function: { name: 'generate_html' } },
});

const html = completion.choices[0].message.tool_calls?.[0]?.function.arguments;
```

### Claude (新方案)

```typescript
import Anthropic from '@anthropic-ai/sdk';

const anthropic = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });

const message = await anthropic.messages.create({
  model: 'claude-3-5-sonnet-20241022',
  max_tokens: 8192,
  system: 'You are a helpful assistant.',
  messages: [
    { role: 'user', content: prompt },
  ],
  tools: [{
    name: 'generate_html',
    description: 'Generate HTML animation code',
    input_schema: {
      type: 'object',
      properties: {
        html: { type: 'string' },
      },
      required: ['html'],
    },
  }],
});

// Claude 返回 tool_use blocks
const toolUse = message.content.find(block => block.type === 'tool_use');
if (toolUse && toolUse.name === 'generate_html') {
  const html = toolUse.input.html;
}
```

## 优势

### Claude API 优势

1. **更大的上下文窗口**：200K tokens vs OpenAI 16K
   - 可以处理更长的 prompt
   - 适合复杂的 HTML 代码生成

2. **更好的代码生成能力**：Claude 3.5 Sonnet 在代码生成任务上表现优异
   - 更适合生成 HTML/CSS/JavaScript
   - 代码质量更高

3. **Tool use 更直观**：Claude 的 tool use 设计更清晰
   - 不需要 `tool_choice` 强制调用
   - 返回结构更清晰

4. **安全性**：Claude 内置更强的安全检查
   - 减少生成有害内容的风险
   - 更适合生产环境

## 实施调整

### 1. 依赖安装

```bash
cd template/app
npm install @anthropic-ai/sdk
npm uninstall openai
```

### 2. 环境变量

在 `.env.server` 中添加：

```bash
ANTHROPIC_API_KEY=your_anthropic_api_key_here
```

### 3. 代码修改

所有使用 OpenAI 的地方需要修改为 Claude API：

- `src/ai-content/prompt-optimizer/operations.ts`
- `src/ai-content/animation-generator/operations.ts`
- `src/ai-content/shared/env.ts`

### 4. 错误处理

Claude API 的错误类型：

```typescript
import { Anthropic } from '@anthropic-ai/sdk';

try {
  const message = await anthropic.messages.create({...});
} catch (error) {
  if (error instanceof Anthropic.APIError) {
    console.error('API error:', error.status, error.message);
  } else if (error instanceof Anthropic.AuthenticationError) {
    console.error('Authentication error');
  } else if (error instanceof Anthropic.RateLimitError) {
    console.error('Rate limit exceeded');
  }
}
```

## 成本对比

| 模型 | 输入价格 | 输出价格 |
|------|---------|---------|
| GPT-3.5-turbo | $0.0015 / 1K tokens | $0.002 / 1K tokens |
| Claude 3.5 Sonnet | $0.003 / 1K tokens | $0.015 / 1K tokens |

**注意**：Claude 3.5 Sonnet 比 GPT-3.5-turbo 贵，但质量更好。

## 测试策略

由于切换到 Claude API，需要：

1. 更新所有单元测试中的 mock
2. 重新测试 prompt 优化效果
3. 验证 HTML 生成质量
4. 测试 tool use 的可靠性

## 后续优化

可以考虑：

1. **使用 Claude Haiku** 用于简单任务（降低成本）
2. **使用 Claude Opus** 用于复杂任务（提升质量）
3. **模型路由**：根据任务复杂度选择不同模型

---

**文档版本**：1.1  
**最后更新**：2026-08-13  
**状态**：✅ 已批准
