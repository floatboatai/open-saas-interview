# 01 — 路由、Wasp spec 与顶部菜单

Status: resolved
Type: task

## 摘要

新增 Prompt 优化器独立路由与顶部入口，并挂入应用 spec。

## 范围

- 新增 `prompt-optimizer.wasp.ts`：`PromptOptimizerRoute` → `/prompt-optimizer`，`authRequired: true`
- 注册 `optimizePrompt` action（entities: User）
- `main.wasp.ts` 引入 `promptOptimizerSpec`
- `demoNavigationitems` 增加菜单项「Prompt 优化器」

## 验收

- [x] `/prompt-optimizer` 路由存在且需登录
- [x] 顶部菜单可点击跳转
- [x] 与 AI Scheduler / File Upload 同级展示

## 实现指针

- `template/app/src/prompt-optimizer/prompt-optimizer.wasp.ts`
- `template/app/main.wasp.ts`
- `template/app/src/client/components/NavBar/constants.ts`

## Comments

- 2026-07-22：已实现并随功能一并落地。
