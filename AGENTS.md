# open-saas-interview

<!-- loop-plugin:begin -->
## Loop 工程（loop plugin）

本项目启用了「plan → 评审/裁决 → 实现/审计」全自动收敛循环。

给正在执行 `prompt/<slug>.md` 的 agent：一切行为以**任务文件内的协议为准**，本节只是背景。两条仓库级约束：

1. 需要启动新会话时，只能使用任务文件中 SESSION_SKILL 指向的 `prompt/skill/new-*-session.md` 所述方法，禁止自行拉起进程。
2. 过程文档默认产出到 `prompt/output/`，设计文档族固定在 `docs/`：`<slug>.md`（含头部四小节）、`<slug>-review.md`（每轮清空）、`<slug>-adjudication.md`（append-only 账本）。

kill switch：`SCHEDULE.json` 的 `autorun` 不为 `true` 时，启动脚本拒绝拉起任何新会话。放宽或删除完成纪律条目仅允许人工执行。
<!-- loop-plugin:end -->
