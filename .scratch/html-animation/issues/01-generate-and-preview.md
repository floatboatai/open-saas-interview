# 01 — HTML 动画：生成并立即预览

**What to build:** 已登录用户可从顶部导航打开「HTML 动画」页，输入动画 Prompt 并生成；成功后得到可沙箱预览的自包含 CSS HTML 动画，并持久化为动画记录（含自动动画标题）。无订阅时成功一次扣 1 credit；失败不落库、不扣费；空 Prompt / 额度不足 / 模型失败有明确反馈。

**Blocked by:** None — can start immediately

**Status:** resolved

- [x] 顶部导航在「Prompt 优化器」旁有「HTML 动画」，进入 `/html-animation`；未登录会被要求登录
- [x] 提交非空动画 Prompt 可触发生成；进行中有 loading / 防重复提交
- [x] 成功后同页出现沙箱预览，且创建了含动画标题、动画 Prompt、HTML 正文的动画记录
- [x] HTML 动画仅为内联 CSS/`@keyframes`，无 script、无外链
- [x] 无订阅且成功时扣 1 credit；订阅用户不扣；credit 为 0 时返回额度不足并可导向定价
- [x] 模型失败或校验失败不创建记录、不扣 credit，并有错误提示
- [x] 「生成动画」客户端超时单独为 5 分钟（避免默认 10s 先超时、后端仍落库）
