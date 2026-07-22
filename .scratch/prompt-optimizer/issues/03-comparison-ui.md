# 03 — 对比页 UI（优化前后 + 评分）

Status: resolved
Type: task
Blocked by: 02

## 摘要

实现 Prompt 优化器页面：输入原始 Prompt、触发优化、展示**优化结果**对比。

## 范围

- 页面标题与说明文案（Prompt 优化器；说明含同语言约定）
- 输入区独立卡片：多行输入 +「优化 Prompt」+「清除结果」
- 结果区与输入区分开：
  - 综合分横幅（before → after + 分差）
  - 优化前/后并排（小屏堆叠）；优化后可一键复制
  - 维度评分表：维度 | 优化前 | 优化后 | 变化（含短评语）
- credits 用尽（402）时 toast 引导定价页（对齐 Scheduler）

## 验收

- [x] 空输入不可提交 / 有明确提示
- [x] 成功后可见综合分、文本双栏、维度表
- [x] 优化后可复制
- [x] 402 体验与 demo-app 同类
- [x] 刷新后结果消失（仅客户端 state）

## 实现指针

- `template/app/src/prompt-optimizer/PromptOptimizerPage.tsx`

## Comments

- 2026-07-22：初版已实现。
- 2026-07-22：布局重构为「输入区 / 综合分横幅 / 双栏文本 / 维度表」；优化后支持复制。
