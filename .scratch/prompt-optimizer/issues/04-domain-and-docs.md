# 04 — 领域词表与本地文档对齐

Status: resolved
Type: task

## 摘要

把 grilling 共识写入领域词表，并保证本地开发文档与仓库治理可发现本功能。

## 范围

- 根目录 `CONTEXT.md`：Prompt 优化器 ubiquitous language
- 本地启动说明仍以 `本地开发指南.md` 为准（`../../tools/wasp`）
- Spec / Issues 落入 `.scratch/prompt-optimizer/`（本目录）

## 验收

- [x] `CONTEXT.md` 含原始/优化 Prompt、改写、评分维度、优化结果、优化等术语
- [x] `.scratch/prompt-optimizer/spec.md` 存在且与实现一致
- [x] issues 按 `NN-slug` 拆分，非单文件打包

## 实现指针

- `CONTEXT.md`
- `本地开发指南.md`
- `.scratch/prompt-optimizer/spec.md`
- `.scratch/prompt-optimizer/issues/`

## Comments

- 2026-07-22：词表与 tracker 文档已写入；功能实现已完成，相关 issue 标为 resolved。
