# 03 — HTML 动画：Playwright E2E 验收

**What to build:** 用 Playwright 在外部行为层验收 HTML 动画主路径：生成 → 预览 → 列表点选 → 删除 → 额度耗尽，风格对齐现有 demoAppTests。

**Blocked by:** 02 — HTML 动画：记录回看与删除

**Status:** ready-for-agent

- [ ] 已登录用户可打开 HTML 动画页并完成一次生成，预览可见且列表出现动画标题
- [ ] 可点选列表项切换预览
- [ ] 可删除记录且 UI 更新正确
- [ ] 额度耗尽后生成失败，并出现与产品一致的额度不足反馈
- [ ] 测试只断言外部行为（页面可见结果 / 关键 HTTP 结果），不耦合实现细节
