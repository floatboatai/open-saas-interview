# OpenAI 兼容 Base URL — Spec

## 背景

项目内 AI 能力（AI Scheduler、Prompt 优化器）通过官方 `openai` SDK 调用聊天补全。默认指向 OpenAI 官方地址。二次开发常需改用 **OpenAI 兼容网关**（如 DeepSeek：`https://api.deepseek.com`）。

本能力已实现：通过环境变量配置 `baseURL` 与模型名，无需改业务代码即可切换供应商。

## 目标

- 支持可选自定义 OpenAI 兼容 `baseURL`。
- 支持可配置聊天模型名（兼容网关的模型 ID 通常与 OpenAI 不同）。
- 未配置 `baseURL` 时行为与原先一致（走 SDK 默认官方地址）。
- Scheduler 与 Prompt 优化器共用同一套客户端配置。

## 非目标

- 不实现多供应商同时热切换 / 管理后台配置。
- 不封装非 OpenAI 兼容协议的 SDK。
- 不在本 Spec 范围内保证各兼容网关对 function calling 的完整支持（由所选模型/供应商决定）。

## 配置

在 `template/app/.env.server`：

| 变量 | 必填 | 说明 |
|------|------|------|
| `OPENAI_API_KEY` | 是 | API Key（OpenAI 或兼容网关颁发） |
| `OPENAI_BASE_URL` | 否 | 兼容网关根地址；省略则用官方默认 |
| `OPENAI_MODEL` | 否 | 聊天模型名；默认 `gpt-4o-mini` |

DeepSeek 示例：

```bash
OPENAI_API_KEY=sk-...
OPENAI_BASE_URL=https://api.deepseek.com
OPENAI_MODEL=deepseek-v4-flash
```

当前 DeepSeek 官方可用模型名以 API 返回为准（例如 `deepseek-v4-flash` / `deepseek-v4-pro`）。**不要**再填 `gpt-4o-mini` 或已下线的旧名。

改环境变量后需重启 Wasp 服务端（`../../tools/wasp start`）。

## 行为规则

1. 存在非空 `OPENAI_BASE_URL` 时，创建客户端传入 `baseURL`。
2. 未设置或为空时，不传 `baseURL`，使用 SDK 默认。
3. 所有聊天补全的 `model` 字段读取 `OPENAI_MODEL`（有默认值）。
4. AI Scheduler 与 Prompt 优化器均通过共享工厂创建客户端，配置一致。

## 技术落点

- 环境校验：`template/app/src/demo-ai-app/env.ts`（`OPENAI_BASE_URL` optional，`OPENAI_MODEL` default）
- 共享客户端：`template/app/src/server/openaiClient.ts`（`createOpenAiClient` / `getOpenAiChatModel`）
- 调用方：
  - `template/app/src/demo-ai-app/operations.ts`
  - `template/app/src/prompt-optimizer/operations.ts`
- 示例：`template/app/.env.server.example`

## 验收标准

1. 仅配置 `OPENAI_API_KEY`（无 base URL）时，应用可按默认地址启动（密钥有效前提下可调通官方或占位）。
2. 配置 DeepSeek 的 `OPENAI_BASE_URL` + `OPENAI_MODEL=deepseek-chat` + 有效 Key 后，Prompt 优化器或 AI Scheduler 的模型请求打到该网关。
3. 去掉 `OPENAI_BASE_URL` 并重启后，不再向自定义网关发请求。
4. 两处 AI 功能使用同一套 env，无需分别配置两套 base URL。

## 状态

已实现（2026-07-22）。
