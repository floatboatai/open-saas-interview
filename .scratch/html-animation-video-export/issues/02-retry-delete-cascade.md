# 02 — 视频导出：重试、删任务与级联清理

**What to build:** 用户可对 failed 导出任务重试（新建任务并保留失败历史）；可删除 succeeded/failed 任务（成功时删除本地视频文件）；不可删除 queued/processing；删除动画记录时级联删除其全部导出任务与本地文件。

**Blocked by:** 01 — 视频导出：发起任务并下载成片

**Status:** resolved

- [x] failed 任务可重试：新建导出任务（参数可沿用），旧失败任务仍在列表
- [x] 可删除 succeeded / failed 导出任务；succeeded 时一并删除本地视频文件
- [x] queued / processing 不可删除（v1 亦无取消）
- [x] 删除动画记录时级联删除关联导出任务与对应本地文件（含半成品尽力清理）

## Comments

- 2026-07-22：工单 02 已实现。retryExportJob / deleteExportJob + 删动画记录前清理本地视频文件。
