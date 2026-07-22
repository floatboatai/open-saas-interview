# 01 — 视频导出：发起任务并下载成片

**What to build:** 已登录用户在 HTML 动画页选中自己的动画记录后，可选择导出格式（MP4/WebM）与预设录制参数并发起视频导出；系统创建导出任务并经全局串行的后台 Job（Playwright + FFmpeg）处理，成功后可鉴权下载静音视频；同页展示该记录的导出任务列表并在有进行中任务时轮询；不扣 AI credit；缺 Playwright/FFmpeg 时任务失败并给出可读错误。

**Blocked by:** None — can start immediately

**Status:** resolved

- [x] 选中动画记录后预览旁可发起导出；可选 MP4/WebM、时长 5/10/15s、分辨率 720p/1080p（默认 10s + 720p，fps 固定 30）
- [x] 创建导出任务为 queued，写入格式与录制参数；仅所有者可操作；不扣 credit
- [x] Wasp PgBoss Job 全局串行处理：processing → 录制封装 → succeeded（本地文件）或 failed（可读错误）
- [x] 该记录下可见导出任务列表；有 queued/processing 时轮询刷新，终态后停止
- [x] succeeded 提供鉴权下载链接；非成功状态不可下载；成片为静音视频

## Comments

- 2026-07-22：工单 01 已实现。ExportJob 模型 + create/list + PgBoss Job（Playwright+FFmpeg）+ 鉴权下载 API + HTML 动画页导出 UI/轮询。串行认领使用 pg_advisory_xact_lock。