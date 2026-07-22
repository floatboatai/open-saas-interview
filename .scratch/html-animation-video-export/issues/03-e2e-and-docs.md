# 03 — 视频导出：E2E 与依赖文档

**What to build:** 用 Playwright E2E（对标 htmlAnimationTests）验收视频导出主路径；并在本地开发指南中写明 Playwright 浏览器与 FFmpeg 的安装要求及缺依赖时的失败表现。

**Blocked by:** 02 — 视频导出：重试、删任务与级联清理

**Status:** resolved

- [x] E2E 覆盖：选中记录 → 导出（优先 5s + 720p）→ 至 succeeded 并可下载
- [x] E2E 覆盖：失败可测时的重试（新建任务）、删 succeeded/failed、删动画记录后任务/文件清理、导出不扣 credit
- [x] 本地开发指南补充 Playwright 浏览器 + FFmpeg 安装说明与缺依赖失败提示
- [x] 环境不具备依赖时，工单/测试注明跳过或运行条件，不以假成功掩盖录制链路

## Comments

- 2026-07-22：新增 `htmlAnimationVideoExportTests.spec.ts`；缺 FFmpeg 时 skip；服务端缺 Chromium 时验证 failed+重试后明确失败。本地开发指南已补「HTML 动画视频导出」章节。
