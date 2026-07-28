# 裁决记录：AI HTML 动画生成

> 本文件是设计循环唯一的跨轮记忆（append-only），仅由**裁决轮**（additional task 2）写入。驳回理由、复提追踪、修改范围均以它为准。设计文档中不留裁决叙事；跨轮动因一律引用本文件的稳定 ID（`Rj-Fxx`）。

`design-round: 9`

---

## design-round 1

评审对象：`docs/ai-html-animation.md` 初稿（进度账本 `round: 0/20`）；评审输入：`docs/ai-html-animation-review.md`（S-01 + F-01~F-04）。

### 本轮修改的条款 ID 列表

- **新增**：C-25（预览 CSP 强制无外部资源）、C-26（credit 决策纯函数不含 `wasp/server` 导入）。
- **修改**：C-07（补资料性澄清：前缀检查 ≠「无外部资源」）、C-13（rescope 为 credit-gating 谓词 + 显式枚举例外 + 纳入 AccountPage 收敛）。
- 连带同步（非条款权威定义处，仅引用/记账）：进度账本 W-05/W-06/W-07/W-08/W-09 + 新增 W-12；完成纪律 G-UNIT/G-CLIENT 收紧与变更协议动因记录；决策记录 D-04/D-07；术语表；追溯矩阵（S-01 修复 + C-06 行 + C-25/C-26 行 + C-13 行 + 说明）；风险 R-01；验收 A-04/A-06/A-08；背景 §1 现状锚点；入口自检结论。

### 结构违规（无条件修复）

- **S-01｜追溯矩阵字段混用**（已修）：矩阵 C-11/C-14 行「测试工作项」列曾混入验收项 `A-07`/`A-06`。修复：该列仅保留 `W-06`/`W-07`；`A-06`（跨用户 DB 级隔离、依赖密钥）与 `A-07`（事务原子性 DB 级、依赖密钥）移入「验收」列并标注密钥依赖。修复后复核「行为变更条款映射 ≥1 测试工作项」仍成立（C-11→W-06、C-14→W-07；DB 级真实行为由验收列的 e2e 承担，代理性质已在矩阵说明与 G-UNIT 无效证据界定中标注）。

### 逐条裁决（按 severity 高→低）

| 稳定 ID | severity | 主张摘要（一句） | 位置锚点 | 裁决 | 证据/理由 | 修改落点条款 | 复提计数 |
|---------|----------|------------------|----------|------|-----------|--------------|----------|
| R1-F01 | p1 | C-06「禁止外部网络资源」仅靠软提示词、无确定性门禁，且 sandbox 不阻断网络、追溯矩阵夸大 W-05 覆盖。 | C-06；C-07；矩阵 C-06 行 | 采纳 | 亲验：C-07 后处理仅「非空 + `<!doctype html`/`<html` 前缀」（设计 line 107），不扫外链；`sandbox="allow-scripts"` 产生不透明源但**不阻断网络**（被放行脚本仍可 `fetch`/加载外链），故 Task 1 正文 1「不得依赖外部网络资源」可静默违反且无门禁。矩阵 C-06 行「离线样例判定为自包含」并无对应检查，属夸大覆盖（违写作规则）。 | 新增 C-25（渲染层 CSP `default-src 'none'` 强制无外部资源，仅放行内联 + `data:` 图片；G-CLIENT 断言 srcDoc 含该 CSP meta、G-UNIT 断言 CSP 包装纯函数输出，均含 mutation check）；C-07 补资料性澄清「前缀检查 ≠ 无外部资源」；C-06 保留为软指令并在矩阵改为文本代理；同步 D-04、A-08、W-05/W-08/W-09、G-UNIT/G-CLIENT、矩阵。 | 0 |
| R1-F02 | p1 | C-11 事务原子性与 C-14 归属隔离缺无密钥自动门禁，且 A-06 被整体误标为依赖密钥（归属过滤本不需 LLM）。 | C-11；C-14；D-06；R-01；A-06/A-07；G-UNIT 无效证据界定 | 部分采纳 | 采纳部分（属实）：C-14 的归属过滤/倒序**逻辑**不经 LLM 路径，A-06 整体标「依赖密钥」不精确——过滤/倒序由 W-07 `ownedWhere` 无密钥单测（含 mutation check）作行为代理。驳回部分（附证据）：主张「可用 Playwright 直接 seed 两用户记录后分别登录、全程无密钥」低估成本——(1) Wasp 无 `wasp test server`（设计 line 75 已亲验），服务端 resolver 无法在 `wasp test client` 行为级运行；(2) 亲验 `template/app/src/server/scripts/dbSeeds.ts` 的 `seedMockUsers` 只建 `User` 行、**不建 auth identity**，种子用户无法经登录 UI 登入，故「seed→登录→断言隔离」需新增造 auth identity 的 seed 基建或走生成路径（需密钥），非零成本；(3) 归属隔离非「LLM 调用相关逻辑」，Task note 2 的无密钥硬要求不覆盖它，`project-principles.md` §制定方案 4「优先」非「必须」。故跨用户 DB 级隔离保留代理 + 依赖密钥 e2e，升级留 B-01，非阻塞前置项。不降 severity 规避复审——采纳的精确化落文档，被驳回的以证据记此。 | 修改 W-07（`where` 委托 `ownedWhere`、mutation check 明确）、R-01、A-06、矩阵说明、B-01（补 auth-seed 成本实证）；C-14 条款文本不变（其覆盖代理性质已在矩阵/纪律标注）。 | 0 |
| R1-F03 | p2 | G-UNIT 靠 `wasp test client` 跑服务端域纯逻辑，但 `payment/credits.ts` 若抛 `HttpError` 会引入 `wasp/server`，可能无法在客户端测试环境导入，此不确定性未经最小实验。 | C-12；C-13；G-UNIT；D-06；C-24 | 采纳 | 亲验：现有范式 `demo-ai-app/operations.ts:4` 从 `wasp/server` 导入 `HttpError`；G-UNIT 唯一命令为 `wasp test client run`（jsdom），且设计已确认无 `wasp test server`。服务端专用模块能否在客户端测试环境安全导入未经实证，把 C-12/C-13 主无密钥门禁押于此假设有可行性风险（合 §制定方案 3）。采纳其更优结构建议：决策拆为不含 `wasp/server` 运行时的纯分类函数。 | 新增 C-26（credit 决策纯函数不 import `wasp/server` 运行时、仅类型；「credits 不足」→`HttpError(402)` 的转译发生在 action 层）；同步 W-06、D-07、G-UNIT、矩阵 C-26 行、A-04。 | 0 |
| R1-F04 | p2 | C-13「禁止在任一 feature 内重复实现」为绝对措辞，但 `AccountPage.tsx` 内联同义谓词未被枚举为例外亦未纳入收敛，且现状 §1 遗漏该锚点。 | C-13；D-07；§1（line 69）；W-06 | 采纳 | 亲验：credit-gating 谓词（`Active`/`CancelAtPeriodEnd`）除 `operations.ts:101-105` 外，内联重复于 `user/AccountPage.tsx:191-192`（`BuyMoreButton`），设计现状与 D-07/W-06 收敛范围均遗漏之，故按原文实施后 C-13 在库内仍不成立且绝对措辞未枚举例外（违写作规则 4）。补充实证（超出原 finding）：`payment/PricingPage.tsx:62` 的 `isUserSubscribed` 是**不同**谓词（`!= null && != Deleted`，门户启用），`stripe/polar webhook` 中引用是状态映射——二者不得被强制收敛，须作显式例外。 | 修改 C-13（rescope 为 credit-gating 谓词、canonical 于 `payment/plans.ts` 接受 `Pick<User,"subscriptionStatus">`、纳入 AccountPage 收敛、显式枚举 PricingPage/webhook 例外）；新增 W-12（收敛 AccountPage）；§1 补 AccountPage/PricingPage/webhook 锚点；同步 D-07、术语表、矩阵 C-13 行。 | 0 |

### 对账（依据裁决记录）

- 本轮为首个 design-round，裁决记录此前不存在，无既有裁决可对账；四条 finding 复提计数均为 0，无 disputed 项。

### 入口自检

- 修订后已执行入口自检（结构 + 语义），结论覆盖式写入设计文档「入口自检结论（design-round 1 裁决后）」小节：条款 C-01~C-26、工作项 W-01~W-12、门禁/验收 ID 唯一且引用可解析；追溯矩阵全覆盖；S-01 已修；行为变更条款均映射实现 + 测试工作项。

### 终止判定

- review 中存在 p1 finding（R1-F01 采纳、R1-F02 部分采纳），且无一处置为 disputed → 按 additional task 2 终止判定第一分支：**未收敛**，启动独立复审轮（additional task 1），被驳回的 p1 部分（R1-F02 的 DB 级隔离）亦须经独立复核。

---

## design-round 2

评审对象：`docs/ai-html-animation.md`（进度账本 `round: 0/20`，正文标注「design-round 1 裁决后」，即本轮为复审）；评审输入：`docs/ai-html-animation-review.md`（结构违规 0 条 + F-01~F-03）。

### 本轮修改的条款 ID 列表

- **修改**：C-07（前缀判定收紧为 trim + 大小写不敏感，并明确落库 `html` 为去围栏后原始文本、规范化仅用于判定）。
- 连带同步（非条款权威定义处，仅引用/记账）：完成纪律 G-CLIENT（(b) action mock 机制更正为 `vi.mock('wasp/client/operations')`；(c) 增列「声称用 `mockServer` mock action」为无效证据）；背景 §1 测试能力现状（明确 `mockServer` 无 mock action 能力、组件测试 action 走模块 mock）；进度账本 W-05（前缀边界 mutation check 用例）、W-09（对齐 action mock 机制引用）；完成纪律变更协议下新增「design-round 2 修正」记录；Backlog 新增 B-03；入口自检结论更新为 design-round 2。
- 条款文本未改：C-18、C-16、C-17、C-25、C-24（F-01 属门禁机制更正，条款语义不变）。

### 结构违规（无条件修复）

- 本轮评审结论为**无结构违规**（review 一节已核对头部四小节、正文七结构、ID 唯一性、引用可解析、单一事实源）。裁决轮复核一致，无需修复。

### 逐条裁决（按 severity 高→低）

| 稳定 ID | severity | 主张摘要（一句） | 位置锚点 | 裁决 | 证据/理由 | 修改落点条款 | 复提计数 |
|---------|----------|------------------|----------|------|-----------|--------------|----------|
| R2-F01 | p1 | G-CLIENT/W-09 规定用 `mockServer` mock **action**，而 Wasp 客户端测试不支持 mock action，与现状 §1（line 78）自相矛盾，致 C-18 的 action 触发路径（402/错误）无可执行门禁。 | G-CLIENT(b)(c)；W-09；C-18；矩阵 C-18 行 | 采纳 | 亲验（wasp.sh/docs/project/testing + `wasp/client/test` 导出）：`mockServer` 仅返回 `mockQuery`/`mockApi`，无 `mockAction`；官方无客户端 mock action 的受支持方式。亲验 `demo-ai-app/DemoAppPage.tsx:6,150`：页面从 `wasp/client/operations` 直接 import 并 `await` 调用 action，故组件测试控制 action 的正解是 Vitest 模块 mock（`vi.mock('wasp/client/operations')` 局部替身）。原 G-CLIENT(b) 与 W-09 的「`mockServer` mock action」既是框架事实错误、又与 §1 自相矛盾，且使 C-18 的 402/错误行为门禁按原文不可执行——属完成纪律质量缺陷（审查维度 5，p1 定义含此类）。不降 severity 规避复审：机制更正而非放宽，采纳后 C-18 门禁恢复可执行。 | 更正 G-CLIENT(b)（action→`vi.mock`）、G-CLIENT(c)（增无效证据界定「声称用 mockServer mock action」）；同步 §1 现状、W-05/W-09、变更协议 design-round 2 记录；C-18 条款文本不变。 | 0 |
| R2-F02 | p2 | C-07 前缀判定只列小写字面量、未规定去空白，规范形态 `<!DOCTYPE html>` 与前导空白输出会被误判为生成失败（500、不落库、不扣费）。 | C-07；W-05；A-03 | 采纳 | 亲验 C-07 原文仅「以 `<!doctype html`/`<html` 开头」，无 trim / 大小写归一。HTML5 推荐大写 `<!DOCTYPE html>`，去围栏后常带前导换行；按 C-07 字面实现（大小写敏感 `startsWith`、未 `trim`）会误拒合法生成 → 触发 C-07 失败语义。降级豁免不适用：C-07 在 design-round 1 已被修改（补资料性澄清），非「上一轮未修改的稳定文本」，故 p2 不降 p3。修复满足其修复验证标准（W-05 增大写 doctype / 前导空白判有效 + 纯文本判失败的 mutation check 对照）。 | 修改 C-07（trim + 大小写不敏感前缀判定；落库 `html` 为去围栏原始文本）；同步 W-05 测试用例要求；矩阵/门禁不变（C-07 已在 G-UNIT/A-03）。 | 0 |
| R2-F03 | p3 | `getHtmlAnimations` 一次性返回本人全部记录完整 `html`、无分页/投影，历史多时负载偏大。 | C-14；C-15；W-07/W-08；术语表 | 采纳入 Backlog | finding 自陈为「非阻塞工程观察，不违反任务要求或条款」（Task 1 正文 3 未要求分页）。模板阶段不做过度优化（`project-principles.md` §制定方案 5），当前无 by-id 路径不构成正确性缺陷。价值观察，登记 Backlog 供人工处置，不扩写正文。 | 无条款修改；登记 B-03。 | 0 |

### 对账（依据裁决记录）

- 逐条比对 design-round 1 的 R1-F01~R1-F04：本轮 F-01（action mock 机制）、F-02（C-07 大小写/空白）、F-03（分页）与上轮四条 finding 主张、锚点均不同，非复提。三条复提计数均为 0，无 disputed 项。
- R2-F02 锚定 C-07：核对 C-07 自 design-round 1 裁决后确被修改过（补澄清），本轮再修不违反「稳定文本反复产生表述级意见」的降级前提——本轮修的是判定行为（trim/大小写），非重复上轮的资料性澄清。

### 入口自检

- 修订后已执行入口自检（结构 + 语义），结论覆盖式写入设计文档「入口自检结论（design-round 2 裁决后）」：ID 唯一且引用可解析；G-CLIENT(b) 为 action mock 机制唯一权威处、W-09 仅引用（无重复陈述）；行为变更条款均映射实现 + 测试工作项；C-18 门禁恢复可执行、C-07 边界收紧到位。

### 终止判定

- review 中存在 p1 finding（R2-F01 采纳），且其处置非 disputed → 按 additional task 2 终止判定第一分支：**未收敛**，启动独立复审轮（additional task 1），对本轮 R2-F01 的机制更正及 R2-F02 的 C-07 收紧一并独立复核。

---

## design-round 3

评审对象：`docs/ai-html-animation.md`（进度账本 `round: 0/20`，正文尾部标注「design-round 2 裁决后」）；评审输入：`docs/ai-html-animation-review.md`（结构违规 S-01~S-03 + F-01~F-11：p0 0 / p1 4 / p2 4 / p3 3）。

### 本轮修改的条款 ID 列表

- **修改**：C-21（作用域限定为本能力触碰的文件，显式枚举 `template/app/src` 既有 6 处 `process.env` 命中为不可增删改的基线，并明确本能力不新增 env 变量、不改 `src/env.ts`）、C-25（CSP meta 必须先于任何资源引用元素出现，并穷举三种插入情形：有 `<head>` / 无 `<head>` 有 `<html>` / 二者皆无）。
- **新增**：无新增条款（p3 一律入 Backlog，不为其扩写正文）。
- 连带同步（非条款权威定义处，仅引用/记账）：进度账本 W-03、W-05~W-09、W-11、W-12 改写为「不超过两句 + 条款 ID 引用」，新增 W-13（建立并实证门禁运行环境）；完成纪律新增「环境前置」通则与 **G-ENV** 条目，G-LINT/G-PRETTIER 的 (a) 更正，G-UNIT 的 (a)/(b) 备用路径/代理对象列与 G-CLIENT 的 (a)/代理对象列重写，G-COMPILE 环境受限处置，变更协议下新增「design-round 3 修正」记录；§1 背景与现状新增「lint 规则现状」「门禁环境现状」两条实测锚点；追溯矩阵 C-05/C-11/C-13/C-14/C-21/C-22 行与说明段（重写为 4 点）；风险 R-01/R-02/R-03；验收 A-06/A-07/A-08；决策记录 D-06；术语表（`ownedWhere` → `ownedAnimationsQueryArgs`）；Backlog B-03 更新与 B-04~B-07 新增；**删除**文末「入口自检结论」小节。

### 结构违规（无条件修复）

- **S-01｜第 8 个正文小节 + 修订叙事 + 条款复述**（已修）：删除文末「入口自检结论（design-round 2 裁决后）」整节（含其后遗留的「语义自检」条目）。入口自检此后**只执行、不写回设计文档**，结论记入本文件本轮「入口自检」段。
- **S-02｜工作项声明复述条款细节**（已修）：W-03、W-05、W-06、W-07、W-08、W-09、W-11、W-12 逐条改写为「不超过两句 + 见 C-xx」形式，删去对 C-07 归一化规则、C-13/C-26 类型与导入约束、G-CLIENT(b) mock 机制、C-13 例外清单的复述。
- **S-03｜完成纪律 (a) 与追溯矩阵不一致**（已修）：C-03、C-05、C-06、C-10、C-15 补入相应门禁的 (a) 字段。裁决轮复核时发现同类缺口不止 review 所列 5 条，一并对齐：C-01→G-CLIENT(a)、C-13→G-UNIT(a) 并从矩阵 C-13 行删去无判别力的 G-LINT、C-24→G-CLIENT(a)、C-05→矩阵改为 `G-UNIT、G-COMPILE`。
  - 连带效应：使 C-15 在 G-UNIT (a) 中获得**真实**覆盖（而非名义覆盖），要求该门禁的被测纯函数同时产出 `orderBy`，故 W-07 的抽出物由 `ownedWhere` 改为 `ownedAnimationsQueryArgs(userId)`（术语表同步）。该改动属 S-03 的无条件修复范围，非为 p3 扩写正文（见 R3-F05 裁决）。

### 逐条裁决（按 severity 高→低）

| 稳定 ID | severity | 主张摘要（一句） | 位置锚点 | 裁决 | 证据/理由 | 修改落点 | 复提计数 |
|---------|----------|------------------|----------|------|-----------|----------|----------|
| R3-F01 | p1 | 完成纪律的门禁在本仓库环境中全部不可复跑，且从未按「最小实验」实证；账本无工作项负责建立门禁环境。 | G-COMPILE/G-UNIT/G-CLIENT/G-LINT/G-PRETTIER；D-06；C-24；R-02 | 采纳 | 亲验复现：`command -v wasp` 无输出；仓库根与 `template/app` 均无 `node_modules`、`template/app` 无 `.wasp`；`find template/app/src -name "*.test.*"` 为空。即连「每轮必跑」的 G-LINT/G-PRETTIER 当前亦不可执行，而 C-24/D-06 把「无密钥单测」作为整个方案的验证支柱，实现轮按 additional task 3 第 4 条将无证据可挂。此为完成纪律质量缺陷（审查维度 5）。不降 severity 规避复审。 | 新增 W-13（建立并实证门禁环境，含依赖安装与 Wasp CLI，工具链缺失时如实记为不可执行）；完成纪律新增「环境前置」通则（不可执行 ≠ 通过，关联工作项不得置 closed）；G-UNIT (b) 增列 `template/app` 内直跑 `vitest` 的**备用路径**（依 C-26，纯函数不含 `wasp/*` 运行时导入；须由 W-13 先行实证方可采用）；R-02 扩为覆盖 G-COMPILE/G-UNIT/G-CLIENT；§1 增「门禁环境现状」实测锚点。 | 0 |
| R3-F02 | p1 | C-25 未规定 CSP meta 的插入位置与 `<head>` 缺失时的行为，按字面实施可被绕过。 | C-25；D-04；W-05、W-08 | 采纳 | 亲验 C-25 原文仅「在其 `<head>` 注入」。`<meta>` 交付的 CSP 只对其被解析**之后**的资源请求生效，故 meta 追加在既有 `<link href="https://…">` 之后不阻断该外链，D-04 寄托于 C-25 的唯一保证落空；且 C-07 允许通过的文档可完全无 `<head>`（如 `<html><body><script>…`），此时包装函数的正确输出不可判定——同时违反写作规则 4（绝对措辞须显式枚举例外）。 | 修改 C-25：meta **必须**先于任何资源引用元素出现；穷举三种插入情形（(i) 有 `<head>` → 首个子节点；(ii) 无 `<head>` 有 `<html>` → 紧随 `<html>` 起始标签创建 `<head>` 并置 meta 为首子节点；(iii) 二者皆无 → doctype 之后、其余内容之前创建 `<head>`）；W-05 增两类边界用例。 | 0 |
| R3-F03 | p1 | G-UNIT/G-CLIENT 对 C-25 只能产出文本存在性证据，却被标注/称述为「行为」门禁。 | G-UNIT/G-CLIENT 代理对象列；追溯矩阵说明；A-08 | 采纳 | 亲验：jsdom 不实现 CSP，亦不加载 sandbox iframe 内资源，故断言 `srcDoc` 含 meta 无法证明「外部资源被阻断」。设计文档规范二、2 明确「文本存在性证据不得充当行为遵从证据」，而 G-CLIENT 代理对象列写「行为」、矩阵说明写「有 G-UNIT/G-CLIENT 行为门禁」、A-08 写「CSP 阻断一切外部资源」——判定强度与声明类型不匹配（审查维度 5）。 | G-UNIT 代理对象列显式标注 `C-06、C-25=文本/结构代理`，G-CLIENT 同（并区分 C-16/C-17/C-18/C-24 为行为、C-01 为结构代理）；矩阵说明重写为 4 点，第 2 点如实声明 C-06/C-25 为文本/结构代理并把行为缺口指向 R-03；A-08 拆为行为部分（C-16/C-17）与文本/结构代理部分（C-25）；R-03 增记「CSP 实际阻断效果无自动化行为门禁」。 | 0 |
| R3-F04 | p1 | G-LINT 宣称覆盖 C-21 缺乏依据，C-21 实际无有效门禁。 | G-LINT (a)；W-11；C-21；矩阵 C-21 行 | 采纳（门禁形态按证据修正） | 亲验 `eslint.config.js` 全文（76 行）：仅 `js.configs.recommended`、`tseslint.configs.recommended`、react/react-hooks 规则与 globals 块，**不存在**任何 `no-restricted-*` 或针对 `process.env` 的规则；`eslint.config.js:58,69` 反而把 `process` 显式声明为可用 global。故 ESLint 对裸读 `process.env` 无判别力，(a) 中「或审阅」亦非可复跑命令。**但驳回其建议的具体命令**：`! grep -rnE "process\.env" template/app/src`（期望零命中）按现状必然失败——亲验既有合法命中 6 处（`src/env.ts:13,14` 说明性注释、`payment/polar/webhook.ts:61,63`、`payment/stripe/webhook.ts:59,61`，后四处均为 `NODE_ENV` 判定），本能力无权删改。 | 重写 C-21（作用域限于本能力触碰文件；显式枚举上述 6 处为**基线**，本能力禁止增删改；不新增 env 变量、不改 `src/env.ts`）；新增门禁 **G-ENV**：grep 命中集合必须与 C-21 枚举的基线**逐行一致**，且 `git diff --exit-code template/app/src/env.ts` 退出码为 0；(c) 增列无效证据「以『grep 无输出』而未核对基线逐行一致」「以 ESLint 通过充当本条证据」；G-LINT (a) 更正为 C-22/C-23；矩阵 C-21 行改为 `G-ENV、G-COMPILE`，W-11 证据引用同步；§1 增「lint 规则现状」实测锚点。 | 0 |
| R3-F05 | p2 → **降级 p3** | `ownedWhere` 纯函数无法覆盖 C-15 的倒序要求，其 mutation check「改倒序即变红」不可实现。 | W-07；C-14、C-15；矩阵 C-15 行 | 降级后**已由 S-03 无条件修复覆盖**，无残留入 Backlog | 主张属实（仅返回 `where` 的纯函数不含 `orderBy`，「改倒序即变红」在该形态下不可能成立）。但按对账降级规则：其锚定条款 C-14、C-15 在上一轮评审时已存在且未在 design-round 2 裁决中修改 → p2 降 p3。降级不改变结论：S-03 要求 C-15 出现在某门禁 (a) 且具**真实**覆盖，而真实覆盖必然要求被测纯函数产出 `orderBy`，故该抽出物形态属结构违规的无条件修复范围，与 p3 是否扩写正文无关。选项取 review 的 (i)。 | W-07 抽出物改为 `ownedAnimationsQueryArgs(userId)`（同时产出归属过滤与排序）；术语表键名同步；矩阵说明 3 同步；不新增条款、不扩写正文。 | 0 |
| R3-F06 | p2 | A-06/A-07 依赖的「密钥 e2e」既无工作项产出，文中定位又与 B-01 的「手动验收」自相矛盾。 | A-06、A-07；R-01；B-01；W-03；矩阵 C-11/C-14 行 | 采纳（取选项 ii） | 锚点为验收项/风险/Backlog/账本，**非条款**，对账降级规则不适用，按 p2 就事论事裁决。亲验属实：W-01~W-12 无任何工作项负责 `template/e2e-tests` 新增 spec，完成纪律无以 Playwright 为 (b) 的条目，而同文档 B-01 称其为「手动验收」——同一事实两种定位，违反单一事实源。取选项 (ii) 而非 (i)：新增依赖真实密钥的 e2e 门禁将造出实现轮在无付费密钥环境下永远无法关闭的工作项，与 Task 1 note 2「验证路径不得依赖真实付费密钥」直接冲突。 | A-06/A-07 改写为「需真实 `OPENAI_API_KEY` 的**人工验收步骤**（不在本次自动化交付范围，见 R-01）」；R-01 如实登记该覆盖缺口；D-06、矩阵 C-11/C-14 行与说明 3、W-03 证据引用同步；全文不再承诺「由 e2e 验证」（`grep` 复核：余下「e2e」仅出现在 B-01 的升级提案、§1 对既有 demo e2e 依赖密钥的事实陈述、D-06 的被否选项列）。 | 0 |
| R3-F07 | p2 | G-PRETTIER 的 (a) 引用条款错误（写 C-23（格式），实际格式化要求在 C-22）。 | G-PRETTIER (a) | 采纳 | 亲验 C-23 原文为「禁止用 `any`/`@ts-ignore`/`eslint-disable`/删除跳过测试/放宽断言使门禁通过」，不含任何格式化要求；要求跑 `npm run prettier:check` 的是 C-22。括注「（格式）」属就地补充约束语义，违反单一事实源。锚点为纪律条目 (a) 字段，非条款文本，对账降级规则不适用。 | G-PRETTIER (a) 改为「C-22（格式化门禁）；C-23（禁止以绕过手段使其通过）」；对称修正 G-LINT (a) 为「C-22（lint 门禁）；C-23（…）」；矩阵 C-22 行门禁列相应为 `G-SYNC、G-LINT、G-PRETTIER`。 | 0 |
| R3-F08 | p2 → **降级 p3** | C-22 的派生同步范围遗漏 `opensaas-sh/app_diff/migrations/`，新增模型将致派生站点 schema drift。 | C-22；W-10；§1 派生差量描述 | 降级后入 Backlog（B-04，标注**建议人工优先处置**） | 主张属实且已亲验：`template/app` 无 `migrations/`，而 `opensaas-sh/app_diff/migrations/` 有 14 个迁移目录 + `migration_lock.toml.diff`，且存在模板 schema 变更对应迁移的先例（`20250806121259_add_s3_key_file` ↔ `model File.s3Key`）；新增 `HtmlAnimation` 后 `dope.sh patch` 仍退 0（G-SYNC 通过）而站点 drift。但按对账降级规则：锚定条款 C-22 在上一轮评审时已存在且未在 design-round 2 裁决中修改 → p2 降 p3，按协议不得为 p3 扩写正文，故不改 C-22 正文。因其为实质缺口而非表述问题，在 Backlog 中显式标注「建议人工优先处置」并写明若采纳时 C-22/W-10/G-SYNC 的确切改法。 | 无条款修改；登记 B-04。 | 0 |
| R3-F09 | p3 | 生成 action 的返回契约未定义。 | C-11；W-03、W-08 | 采纳入 Backlog | 属实：C-01~C-12 未规定 `generateHtmlAnimation` 成功时的返回形态。协议禁止为 p3 扩写正文，故不新增条款；实现轮若需该契约，按 additional task 3 第 3 条登记为计划外必要工作项后再实施（已写入 B-05）。 | 无条款修改；登记 B-05。 | 0 |
| R3-F10 | p3 | C-09 未明确字节上限作用于哪一段文本。 | C-09；C-07、C-10 | 采纳入 Backlog | 部分属实：C-09 确未逐字写明度量对象，但由 C-07（落库 `html` 为去围栏后原始文本）与 C-11（`html` 即生成内容）可唯一推得为去围栏后的落库文本，故不构成不可判定，仅使「含围栏时超限」的边界用例依赖推断。p3 不扩写正文。 | 无条款修改；登记 B-06。 | 0 |
| R3-F11 | p3 | G-SYNC 的 template-test 半边对本次改动几乎无判别力，文档未说明。 | G-SYNC；C-22；R-02 | 采纳入 Backlog | 亲验属实：`template-test/tools/patch.sh:20` 的 base 由 `wasp new -t saas base-app` 从**上游发布模板**生成（对比 `opensaas-sh/tools/patch.sh` 末行 base 为 `template/app`），且 `template-test/app_diff` 不含本方案触碰的任何文件。C-22 对 template-test 的要求源自项目原则须保留。p3 不扩写正文（不改 G-SYNC (c)），观察与确切改法记入 Backlog。 | 无条款修改；登记 B-07。 | 0 |

### 对账（依据裁决记录）

- 逐条比对 design-round 1（R1-F01~R1-F04）与 design-round 2（R2-F01~R2-F03）：本轮 F-01~F-11 的主张与位置锚点均与既有 7 条不同（既有各条分别锚定 C-06/C-07 语义、C-11/C-14 覆盖强度、C-26 可行性、C-13 收敛范围、action mock 机制、C-07 大小写空白、分页），无一构成复提。**11 条复提计数均为 0，无复提计数达 2 者，本轮无新增 disputed 项，争议项小节保持为空。**
- **p2 → p3 降级（规则：p2 锚定的条款在上一轮评审时已存在且未在上一轮裁决中修改）**：
  - R3-F05 锚定 C-14、C-15 —— 核对 design-round 1、2 的「本轮修改的条款 ID 列表」，两轮均未修改 C-14/C-15 → **降级 p3**。
  - R3-F08 锚定 C-22 —— 两轮均未修改 C-22 → **降级 p3**，入 B-04。
- **未降级的 p2 及理由**：R3-F06 锚定 A-06/A-07、R-01、B-01、W-03（验收项/风险/Backlog/进度账本），R3-F07 锚定 G-PRETTIER 的 (a) 字段（完成纪律条目）——两者锚定对象均**非规范性条款**，降级规则按字面不适用，故按 p2 就事论事裁决并落文档。
- 本轮无任何 p0/p1 被降级：F-01~F-04 全部按原 severity 采纳并落入文档修改，未以调整 severity 规避复审。

### 入口自检

修订后已执行入口自检（结构 + 语义），结论如下（按 S-01 裁决，**不写回设计文档**）：

- 结构：头部四小节（进度账本 / 完成纪律 / Backlog / 争议项）+ 正文七小节（背景与现状、目标与非目标、决策记录、规范性条款、术语与键名表、追溯矩阵、风险与验收）齐备且**无第 8 个正文小节**（S-01 已修，机检 `grep "^#\{1,3\} "` 复核）。
- ID 唯一性与可解析：条款 C-01~C-26 共 26 条无重复；工作项 W-01~W-13 各出现一次；门禁 G-LINT/G-PRETTIER/G-ENV/G-COMPILE/G-UNIT/G-CLIENT/G-SYNC、验收 A-01~A-09、风险 R-01~R-04、Backlog B-01~B-07、决策 D-01~D-07 引用均可解析；`ownedWhere` 已无残留引用。
- 覆盖：追溯矩阵覆盖全部 26 条条款；每条条款在其矩阵行所列门禁的 (a) 字段中均可找到（S-03 已修）；每条行为变更条款均映射 ≥1 实现工作项与 ≥1 测试工作项，非行为条款的豁免理由写在矩阵说明 1。
- 单一事实源：CSP 注入规则仅在 C-25 陈述、env 基线仅在 C-21 枚举、action mock 机制仅在 G-CLIENT (b) 陈述，其余位置只引用 ID；进度账本各工作项声明均 ≤2 句。
- 判定强度：所有门禁均声明代理对象；C-06/C-25 已标为文本/结构代理，C-11/C-14 的 DB 级/事务级已标为结构/行为代理，文档中不再出现「C-25 已有行为门禁」一类表述。
- **遗留缺口（如实记录，非本轮可闭合）**：全部门禁在本机当前环境不可执行（无 Wasp CLI、未安装依赖），故本轮**未能**对新增/收紧的每轮必跑门禁（G-ENV 及 G-LINT/G-PRETTIER 的 (a) 更正）执行「注入缺陷会变红」的实证；该实证义务归 W-13，风险登记于 R-02，实现轮在 W-13 关闭前不得据这些门禁关闭其他工作项。

### 终止判定

- review 中存在 p1 finding（R3-F01~R3-F04），且四条处置均为采纳（无一置为 disputed）→ 按 additional task 2 终止判定第一分支：**未收敛**，以 `Please execute prompt/ai-html-animation.md Task 1 additional task 1.` 启动独立复审轮；R3-F04 中被驳回的部分（review 建议的零命中 grep 命令）与本轮新增的 G-ENV、W-13、C-21/C-25 修订须经独立复核。

---

## design-round 4

评审对象：`docs/ai-html-animation.md`（进度账本 `round: 0/20`，条款 C-01~C-26、工作项 W-01~W-13）；评审输入：`docs/ai-html-animation-review.md`（结构违规 SV-01~SV-03 + F-01~F-11：p0 0 / p1 1 / p2 7 / p3 3）。

### 本轮修改的条款 ID 列表

- **新增**：C-27（新页面必须在 `NavBar/constants.ts` 的 `demoNavigationitems` 与 `user/constants.ts` 的 `userMenuItems` 两处登记入口，目标取自 `routes`）、C-28（C-11 的落库参数与事务组成由 `persistence.ts` 的纯函数 `animationPersistencePlan` 唯一构造）。
- **修改**：C-12（补次序子约束：credits 决策在 action 中的执行位置必须与 `generateGptResponse` 一致，位于 LLM 调用与后处理校验之后）、C-13（补「跨 feature 引用例外」显式枚举：`payment/plans.ts` 与 `payment/credits.ts` 为 payment 对外契约面，例外范围仅限这两个文件）、C-22（受影响 diff 产物补 `src/client/components/NavBar/constants.ts.diff`）、C-24（把「确定性核心」改为**穷举**并扩展至 `previewDocument.ts`、`ownership.ts`、`persistence.ts`，同时把「禁止 import `wasp/*` 运行时（仅可类型）」提升为该核心全体的模块约束）、C-25（CSP meta 插入点改由 HTML 规范解析确定——必须以 `DOMParser` 的 `text/html` 解析后插入 `document.head` 首子节点再序列化；三种插入情形收敛为一种，大小写不敏感/token 级匹配/`head` 必然存在三项性质随之成立且逐字写出）。
- 连带同步（非条款权威定义处，仅引用/记账）：进度账本 W-03/W-05/W-06/W-07/W-09/W-10/W-13 改写，新增 **W-14**（导航入口登记）与 **W-15**（`animationPersistencePlan` 及其单测）；完成纪律的「权威源提醒」段、G-COMPILE (a)(b)(c)、G-UNIT (a)(b)(c)、G-CLIENT (a)(c)、变更协议段重写，**删除**表下三段「design-round 1/2/3」修订叙事；§1 新增三条实测锚点（credits 判定位于 LLM 调用之后并附源码注释锚点、两处导航常量与派生 diff/e2e grep 结论、`src/shared/` 内容与 4 处跨 feature payment 引用）并修正 template-test 括注；决策记录 D-04、D-07 的被否选项列补项；术语表 `htmlDocument.ts` 行更正并新增 `previewDocument.ts`、`animationPersistencePlan` 两行；追溯矩阵 C-11/C-24 行修正、新增 C-27/C-28 行、说明 2/3/4 重写；验收 A-01/A-04/A-05/A-08；风险 R-03。

### 结构违规（无条件修复）

- **SV-01｜文档内保留逐轮修订叙事**（已修）：删除 §二 完成纪律表下方「design-round 1 收紧 / design-round 2 修正 / design-round 3 新增、收紧」三段共 8 行。「变更协议」段改写为：本表当前全部条目为实现循环开始前（`round: 0`）的初始化基线，设计循环内的逐轮变更史见同目录裁决记录。未采用 review 提供的「条目行内以 `Rj-Fxx` 短标注」备选，因逐轮标注同样会随轮次增长且与三.3 的意图相悖。附带清理：§1 与 B-04 中「本轮核对/本轮实测」的轮次相对措辞改为绝对措辞。
- **SV-02｜W-03 陈述了无条款承载的次序约束**（已修）：取 review 选项 (a)。亲验 `template/app/src/demo-ai-app/operations.ts`：登录校验（:31）→ 入参校验（:38）→ **LLM 调用（:51）** → 落库参数构造（:59）→ **credits 判定/扣减（:76）与 402（:88）** → `prisma.$transaction`；源码注释 :68-75 明示这是「生成失败不扣费」的刻意取舍。Task 1 正文 4 要求「与 `generateGptResponse` 相同的订阅判定与扣减规则」，故该次序是被要求复现的行为，删除（选项 b）会把它降为实现轮可任选、审计轮不可裁的空白。落点并入 **C-12**（同一主题的既有权威条款）而非新增条款，避免条款膨胀；W-03 改为引用 C-12。
- **SV-03｜术语表 `htmlDocument.ts` 行与 W-05 不一致**（已修）：该不一致的根因是 W-05 曾把 C-25 的预览 CSP 包装函数与服务端后处理放在同一模块。裁决取「拆分」而非「补引用」：`htmlDocument.ts` 行更正为服务端纯后处理/校验（C-07~C-10，模块约束见 C-24），新增 `previewDocument.ts` 行承载 C-25 的客户端预览包装（其需 `DOMParser`，属客户端能力，与服务端后处理同置会使模块的运行环境依赖含混）；W-05 声明同步拆为两个模块与两个用例文件。

### 逐条裁决（按 severity 高→低）

| 稳定 ID | severity | 主张摘要（一句） | 位置锚点 | 裁决 | 证据/理由 | 修改落点 | 复提计数 |
|---------|----------|------------------|----------|------|-----------|----------|----------|
| R4-F01 | p1 | G-UNIT 的判定强度与被测对象类型不匹配，未导入其自述来源 `test-design-methodology.md` 的派生方法选型与完成定义，产生可预见的 false pass。 | G-UNIT (b)(c)；C-07、C-25、C-12；W-05、W-06 | 采纳 | 亲验方法论全文（41 行）：选型表第 1 行「纯函数 / reducer / normalizer / **文档操作** → 属性测试：生成操作序列 + 不变量预言机」，第 4 行「多因子守卫谓词 / 配置规则 → pairwise 覆盖数组，喂给表驱动用例；禁止手写全笛卡尔积、禁止每次运行随机采样」；完成定义第 4 条要求预言机阳性对照、第 6 条要求种子化且有界；开篇自述「完成纪律中判定型条目的强度依据即来自这里」，而完成纪律「变更协议」也把它列为来源。核对原 G-UNIT (b)(c)：全表无任何关于派生方法、不变量预言机、阳性对照、种子化的要求，W-05 的完成判据是「覆盖 C-25 三种插入情形」——逐例枚举。finding 给出的 false pass 实证成立：按「三情形」写的用例对 R4-F02 的缺陷必然全绿，而「meta 先于任意资源引用元素」的不变量必然报红。属完成纪律质量缺陷（审查维度 5），不降 severity 规避复审。 | G-UNIT (b) 重写为三组派生方法：(1) C-07 去围栏/规范化与 C-25 包装属文档操作 → 属性测试 + 不变量预言机（至少「CSP meta 先于任意 `<script>`/`<link>`/`<img>`/`<style>`」「去围栏对已去围栏文本幂等」），输入由种子化生成器产出且须含大小写变体、注释/脚本文本内的 `<head>`/`<html>` 字面量变体、无 `<head>`/无 `<html>` 变体；(2) C-12/C-13 → pairwise/全转移表驱动（订阅状态 × credits 边界），禁全笛卡尔积与每次运行随机采样；(3) C-14/C-15 的 `ownedAnimationsQueryArgs` 与 C-11/C-28 的 `animationPersistencePlan` → 表驱动 + 不变量预言机。并要求全部判定型套件满足完成定义第 4~6 条。(c) 增列三项无效证据：无预言机阳性对照、非种子化或无界随机、以逐例枚举替代 (b) 指定的派生方法。W-05/W-06/W-07/W-15 的证据引用改为指向 G-UNIT (b)，不再以「覆盖三种情形」为判据；该要求全文只在 G-UNIT (b)(c) 陈述一次。 | 0 |
| R4-F02 | p2 | C-25 的「三情形穷举 / 插入点唯一确定」不成立：未规定大小写敏感性与 token 级匹配，大写标签与注释/脚本内字面量会使 meta 落到外链之后。 | C-25 | 采纳（**修复力度强于 review 建议**） | 亲验两条反例成立：`<!DOCTYPE html><HTML><HEAD>…` 通过 C-07（其明文要求大小写不敏感）却在大小写敏感的字符串实现下落入情形 (iii)；`<script>document.write("<head>")</script><script src="https://…">` 在朴素定位下把 meta 插到外链之后，直接违反 C-25 自身的「必须先于任何资源引用元素」。review 建议的三项补丁（大小写不敏感 + token 级匹配 + 无法唯一确定时的兜底分支）能消除缺陷，但仍把「等价于 HTML 解析器」的义务留给实现轮用字符串规则复刻，且第 3 项要求为一个**不会发生**的情形设计失败分支。故改为更强修复：插入点由 `DOMParser` 的 `text/html` 规范解析确定。该机制下三项性质由构造成立（解析器按规范归一化标签名；识别基于 token，注释与脚本/样式文本不产生标签；`head` 缺失时由解析器隐式创建，故不存在不可确定情形），且 R4-F01 要求的「meta 先于任意资源引用元素」不变量可被属性测试判定。为使 review 的修复验证标准逐字可核，上述三项性质在 C-25 中显式写出（含「无需兜底失败分支」的理由），不留待读者推断。 | 重写 C-25（解析式插入点 + 三项性质显式化 + 由 `previewDocument.ts` 完成、禁改写落库 `html`）；C-24 纳入 `previewDocument.ts` 并允许其依赖 `DOMParser`；D-04 被否选项补「朴素字符串匹配定位插入点」及否因；W-05 拆出 `previewDocument.ts` 与其用例；G-UNIT (b) 的属性测试输入要求覆盖大写与字面量变体；矩阵说明 2、R-03、A-08 同步为「插入位置可被预言机判定，CSP 实际阻断效果仍无行为门禁」。 | 0 |
| R4-F03 | p2 | `payment/credits.ts` 作为跨 feature 复用点与「代码职责 3」冲突，且 D-07 未记录 `src/shared/` 的否因。 | D-07；C-13；术语表 | 采纳选项 (b)（维持落点 + 补否因 + 显式例外） | 亲验 `template/app/src/shared/`：仅 `common.ts`（DocsUrl/BlogUrl）与 `utils.ts`（`assertUnreachable`、`throttleWithTrailingInvocation`），均与业务域无关。同时亲验模板既有事实：跨 feature 直接 import payment 契约共 4 处——`analytics/stats.ts:8,9`、`demo-ai-app/operations.ts:14`、`user/AccountPage.tsx:17`、`user/operations.ts:9`（均指向 `payment/plans` 或 `payment/paymentProcessor`）。故「payment 对外契约文件即跨 feature 复用点」是模板既定形态；把 credits 语义搬到 `src/shared/`（选项 a）会使 payment 契约散落两处、与 4 处先例不一致，并把订阅/credits 域语义塞进域无关工具目录。取 (b)：维持 `payment/credits.ts`，按写作规则四.4 把该跨 feature 引用作为**显式例外**写入 C-13 而非留待读者推断。 | D-07 被否选项列补 `src/shared/` 及否因；C-13 补「跨 feature 引用例外（显式枚举）」——例外范围仅限 `payment/plans.ts` 与 `payment/credits.ts`，禁止 import payment 其它内部实现；§1 补 `src/shared/` 内容与 4 处引用的锚点。术语表、C-26、W-06 落点本已一致，无需改动。 | 0 |
| R4-F04 | p2 | 新页面无导航入口，A-01 缺可达路径；补齐入口又会使 C-22 的受影响 diff 枚举不完整。 | W-08、C-19、A-01、C-22（缺失的条款与工作项） | 采纳 | 亲验：`NavBar/constants.ts:16-20` 的 `demoNavigationitems` 与 `user/constants.ts:4-11` 的 `userMenuItems` 两处均登记了 `DemoAppRoute`，而设计全文（C-01~C-26、W-01~W-13、矩阵、验收）无一处涉及这两个文件；按原文实施后新路由只能手输 URL 到达，A-01 的前提不成立。亲验连带影响：`opensaas-sh/app_diff/src/client/components/NavBar/constants.ts.diff` **存在**（其 hunk `@@ -8,13 +8,14 @@` 正覆盖 `demoNavigationitems`），`src/user/constants.ts` 在两派生项目均无 diff；`template/e2e-tests/tests/` 4 个 spec 经 grep 无导航/菜单断言，故本次补齐不会打破既有 e2e。 | 新增 **C-27**（两处均须登记，`to` 取自 `routes`，禁硬编码路径）；新增 **W-14**（实现）并把导航常量断言并入 W-09（测试）；C-22 补 `NavBar/constants.ts.diff`，W-10 声明补该产物与 e2e 复核项；矩阵新增 C-27 行（实现 W-14 / 测试 W-09 / 门禁 G-COMPILE、G-CLIENT、G-SYNC / 验收 A-01），G-COMPILE (a)、G-CLIENT (a) 纳入 C-27 并在 G-CLIENT (c) 增列「仅断言页面可渲染而不断言两处导航常量」为无效证据；A-01 补可达路径。 | 0 |
| R4-F05 | p2 | G-COMPILE 的回退命令（`wasp start` + 留存无类型错误日志）不是可复跑的判定型门禁。 | G-COMPILE (b) | 采纳 | 属实：`wasp start` 是长驻进程、无判定性退出码，「留存日志」的判据是人工阅读，违反完成纪律对 (b)「可复跑门禁命令或可机检产物」的硬要求；且按矩阵 G-COMPILE 是 C-01/C-11/C-19/C-20/C-21/C-27 的唯一自动化门禁，该回退非边缘条目。锚点为完成纪律 (b) 字段（非规范性条款），按 R3-F07 先例对账降级规则不适用，按 p2 就事论事裁决。亲验工程结构以给出可判定候选：`template/app/tsconfig.json` 为 references 型（`files: []` + 引用 `tsconfig.src.json`/`tsconfig.wasp.json`），`tsconfig.src.json` `composite: true` 且 `include: ["src"]`，`tsconfig.wasp.json` `noEmit: true` 且 include `**/*.wasp.ts` 与 `.wasp/out/types/spec`；`template/app/package.json` 无 scripts，故命令须以 `npx` 直呼。 | G-COMPILE (b) 重写为退出码判定：本体 `wasp build`（退出码 0），失败时改以 `template/app` 内退出码为 0 的类型检查命令为本体（候选 `npx tsc --noEmit -p tsconfig.src.json` / `npx tsc -b`，附上述工程结构事实），`wasp start` 降级为仅生成 `.wasp/out` 的**环境准备**；(c) 增列「以人工阅读日志/『留存无类型错误日志』代替退出码判定」为无效证据；W-13 证据引用要求记录该命令的实跑退出码。 | 0 |
| R4-F06 | p2 | 矩阵 C-11 行的测试工作项填 W-06 属空映射，掩盖真实覆盖缺口。 | §6 追溯矩阵 C-11 行 | 采纳选项 (a) | 属实：W-06 的证据是 `src/payment/credits.test.ts`，该文件不含也不可能含关于 `HtmlAnimation` 记录条数与字段集合的断言，矩阵映射仅形式性满足机械检查。**驳回选项 (b)**（把 C-11 测试列改为显式豁免）：C-11 是不折不扣的行为变更条款，设计文档规范二.6 要求此类条款同时映射实现与测试工作项，把它加入说明 1 的豁免清单等于用豁免掩盖可消除的缺口；而 C-11 中「恰一条 create + 字段集合完整 + 是否含扣减片段」这部分**完全可在无密钥下判定**，只是当前无纯函数承载它。故取 (a)，复用 `ownedAnimationsQueryArgs` 的同类模式。真正无自动化门禁的只剩事务**提交**语义（DB 级），继续如实登记于说明 3 与 R-01。 | 新增 **C-28**（`animationPersistencePlan` 唯一构造落库参数与事务组成：恰一条 create、`data` 字段集合等于 C-11 枚举、零或一条取自 C-13 builder 的扣减片段；action 仅做映射）；新增 **W-15**（实现 + 单测）；矩阵 C-11 行测试列改为 W-15、新增 C-28 行；G-UNIT (a)(b) 纳入 C-11/C-28 并规定其派生方法与不变量；说明 3 区分「参数/组成有行为代理」与「DB 级提交语义无门禁」；A-05 同步。 | 0 |
| R4-F07 | p2 | C-24 的作用域不覆盖 `ownership.ts` 与 C-25 的包装函数，使 G-UNIT (b) 回退路径的论证引用悬空。 | C-24；G-UNIT (b) 论证句 | 采纳 | 属实：C-24 原枚举仅「C-07/C-08/C-09 的后处理校验与 C-12 的 credits 决策」，C-26 只约束 `payment/credits.ts`，而 G-UNIT (b) 的回退论证句覆盖三个用例文件（含 `ownership.test.ts`），其被测对象 `ownedAnimationsQueryArgs` 与 C-25 的包装函数均不在枚举内，引用不成立（违四.1「文档内引用全部可解析」）。裁决顺带扩至本轮新增的 `persistence.ts`（W-15/C-28），使 C-24 与 G-UNIT (b) 主/回退路径列举的被测模块完全对齐。 | C-24 重写：确定性核心**穷举**为 `htmlDocument.ts`（C-07~C-09）、`previewDocument.ts`（C-25，可依赖 `DOMParser`）、`payment/credits.ts`（C-12，另见 C-26）、`ownership.ts`（C-14/C-15）、`persistence.ts`（C-11/C-28），并把「禁止 import `wasp/*` 运行时（仅可类型）」提升为该核心全体的模块约束；矩阵 C-24 行的实现列补 W-07、W-15，测试列补 W-07、W-15。 | 0 |
| R4-F08 | p2 | 「每轮必跑」门禁的「注入缺陷会变红」实证只指派了 G-ENV，G-LINT/G-PRETTIER 无人负责。 | 权威源提醒段；W-13 声明与证据引用 | 采纳 | 属实：执行策略为「每轮必跑」的条目共三条（G-LINT、G-PRETTIER、G-ENV），而唯一指派该实证的位置是 design-round 3 叙事段（本轮已按 SV-01 删除）与 G-ENV 的 (c)；W-13 对三者的要求是「实跑通过并留存输出」——只证明当前无违规，不证明有违规会红，与判别力实证是两件事。锚点为完成纪律段落与进度账本（非条款），对账降级规则不适用。附带：SV-01 删除该叙事段后，若不改 W-13，连 G-ENV 的实证指派也会一并消失，故本条与 SV-01 必须一并处置。 | 「权威源提醒」段改写：所有每轮必跑门禁**逐条**适用该实证义务，明确「实跑通过不构成该实证」，义务归 W-13（不再单独点名 G-ENV）；W-13 证据引用重写为三部分——(1) G-LINT/G-PRETTIER/G-ENV **各自**的「注入—变红—还原」记录且注入点须在权威源而非门禁脚本自身；(2) G-COMPILE 的确切命令与实跑退出码（R4-F05）；(3) G-UNIT 主/回退路径的实证结论（R4-F09）。 | 0 |
| R4-F09 | p3 | G-UNIT 回退路径写「理论可行」，但其可行性前提（`.wasp` 缺失时真实 `npm install` 能否成功）未核实。 | G-UNIT (b) 回退路径 | 采纳（就地修正措辞，不扩写正文） | 属实：`template/app/package.json` 声明 `"@wasp.sh/spec": "file:.wasp/spec"`，而 `.wasp` 由 Wasp CLI 生成、当前不存在，dry-run 通过不等于真实安装通过。处置说明：本条落点 G-UNIT (b) 正被 R4-F01 重写，措辞修正是把一句**过强断言**替换为其未验证前提，属删改而非新增正文，故不违反「禁止为 p3 扩写正文」；且该修正是 `project-principles.md` §制定方案 3 的硬要求（不确定行为写明并留给最小实验），若仅入 Backlog，被重写后的 (b) 将继续携带未经证实的断言。不单列 Backlog 条目。 | G-UNIT (b) 删除「理论可行」，逐字列出未验证前提（`file:.wasp/spec` 本地依赖、`.wasp` 由 CLI 生成、jsdom 环境可用性）并重申「未经 W-13 实证前不得作为证据」；W-13 证据引用第 (3) 部分承载该实证。 | 0 |
| R4-F10 | p3 | 方案全文未涉及 `template/e2e-tests`，采纳 F-04 后其影响面无处承载评估。 | §2 非目标；C-22；W-10 | 采纳（并入 W-10 检查项，不扩写正文） | 属实且与 R4-F04 强耦合：本轮新增导航入口（C-27）必然触及 e2e 可能断言的 UI 表面。亲验 4 个 spec 无导航/菜单断言，故当前无阻塞，但该结论须有承载处并在实现轮复核。处置落点为**进度账本 W-10**（非正文），且 review 的修复验证标准明确允许「或 W-10 声明含该检查项」，故不构成为 p3 扩写正文。 | W-10 声明补「复核 `template/e2e-tests/tests/` 是否含导航/菜单断言」，证据引用要求把 grep 命令与结果记入账本；§1 补该 grep 结论的锚点（与 C-27 的连带影响同处陈述）。 | 0 |
| R4-F11 | p3 | §1 对 `template-test/app_diff` 的括注「仅 auth/server/package」不完整（漏 `.env.vault.diff`、`.gitignore.diff`、`deletions`）。 | §1 派生项目差量条 | 采纳（改为引用 B-07，不扩写正文） | 属实：`find template-test/app_diff -type f` 实为 6 项，括注遗漏 3 项；主断言（不含 `schema.prisma.diff`/`main.wasp.ts.diff`）正确。取 review 备选中的「改为引用 B-07」而非「就地补全枚举」：B-07 已含完整枚举，就地补全会在两处重复陈述同一事实（违三.1），且引用式修正使 §1 该句**变短**，不构成为 p3 扩写正文。设计文档规范二.1 要求现状断言经亲验，不修正等于留一条已知不实的事实陈述。 | §1 该括注改为「（其完整文件枚举见 B-07）」。 | 0 |

### 对账（依据裁决记录）

- **复提核查**：逐条比对 design-round 1（R1-F01~R1-F04）、2（R2-F01~R2-F03）、3（R3-F01~R3-F11）的主张与锚点。本轮 11 条中与既有裁决主题最接近的两条经核对**均非复提**：R4-F02 与 R3-F02 同锚 C-25，但 R3-F02 主张「未规定插入位置与 `<head>` 缺失行为」（已在 round 3 采纳并写入三情形），R4-F02 主张「三情形的判定条件本身在大小写与文本假匹配上不成立」——针对的是 round 3 新写入的文本，是新主张；R4-F09 与 R3-F01 同涉门禁环境，但 R3-F01 主张「无工作项负责建立门禁环境」（已由 W-13 采纳），R4-F09 主张「round 3 新增的回退路径措辞强于证据」，亦针对新文本。**11 条复提计数均为 0，无复提计数达 2 者，本轮无新增 disputed 项，争议项小节保持为空。**
- **p2 → p3 降级规则核查**（规则：p2 锚定的条款在上一轮评审时已存在且未在上一轮裁决中修改 → 降级）。design-round 3 修改的条款为 C-21、C-25（无新增条款）。逐条核查 7 条 p2：
  - R4-F02 锚定 C-25 —— C-25 在 design-round 3 被修改 → **不降级**。
  - R4-F06 锚定 §6 追溯矩阵 C-11 行 —— 非条款文本；且该行在 design-round 3 的连带同步中被修改过 → **不降级**。
  - R4-F05 锚定 G-COMPILE (b)、R4-F08 锚定「权威源提醒」段与 W-13 —— 锚定对象为完成纪律条目字段与进度账本，**非规范性条款**，规则按字面不适用（R3-F06、R3-F07 先例）→ **不降级**。
  - R4-F07 锚定 C-24 与 G-UNIT (b) 论证句 —— C-24 本身在 design-round 3 未被修改，但产生该 finding 的文本是 design-round 3 **新增**的 G-UNIT (b) 回退路径论证句（悬空引用由新文本造成，C-24 是修改落点而非生成源），不属规则意图针对的「稳定文本反复产生表述级意见」→ **不降级**。此判断在此显式记录，供下一轮复核。
  - R4-F03 锚定 D-07（决策记录）、C-13、术语表 —— 主张的实质是 D-07 缺少 `src/shared/` 否因（决策记录非条款，规则不适用）；C-13 的例外枚举是该决策结论的连带落点，非独立的表述级意见 → **不降级**。
  - R4-F04 锚定 W-08/C-19/A-01/C-22 且自述为「缺失的条款与工作项」—— 主张核心是**缺一条条款**，不存在「已存在且未被修改的锚定条款」产生该意见；C-22 的补项是新条款 C-27 的连带影响 → **不降级**。
- **p3 处置说明（与「禁止为 p3 扩写正文」的关系）**：R4-F09/F10/F11 三条均未新增条款、未新增正文段落。F-09 落点在完成纪律 G-UNIT (b)（该字段本轮因 R4-F01 已在重写），F-10 落点在进度账本 W-10（review 修复验证标准明确许可该落点），F-11 落点在 §1 且为**删短**（枚举改为引用 B-07）。三条的共同性质是「把一条已知不实或强于证据的既有陈述改正」，属设计文档规范二.1 与 `project-principles.md` §制定方案 3 的合规修正，而非为 p3 增补新规范内容；故不再另立 Backlog 条目。本轮 Backlog 无新增（B-01~B-07 保持不变，B-04 仍标注建议人工优先处置）。
- 本轮唯一的 p1（R4-F01）按原 severity 采纳并落文档，未以调整 severity 规避复审。

### 入口自检

修订后已执行入口自检（结构 + 语义），结论如下（按 R3 的 S-01 裁决，**不写回设计文档**）：

- 结构：头部四小节 + 正文七小节齐备，无第 8 个正文小节（`grep "^## "` 复核输出为 11 个标题，与规范一致）；文档内已无 design-round 修订叙事，亦无「本轮」类轮次相对措辞（`grep -n "design-round\|本轮\|上一轮" docs/ai-html-animation.md` **零命中**）；跨轮溯源仅以稳定 ID 形式保留于 Backlog 条目标注（如 B-04 的 `R3-F08 裁决登记`）与「变更协议」对裁决记录文件的整体指向。
- ID 唯一性与可解析：条款 C-01~C-28 共 28 条，定义处各出现一次且无缺号；工作项 W-01~W-15 各定义一次；G-\* 7 条、A-01~A-09、R-01~R-04、B-01~B-07、D-01~D-07 的引用均可解析，无悬空 ID。
- 覆盖：追溯矩阵 28 行，与条款集合一一对应（机检行数 = 28）；每条行为变更条款均同时映射 ≥1 实现工作项与 ≥1 测试工作项——本轮消除的空映射为 C-11（→ W-15），新增行 C-27（W-14 / W-09）、C-28（W-15、W-03 / W-15）均满足；非行为条款（C-20~C-23）的豁免理由仍集中在说明 1。
- 单一事实源：CSP 插入机制仅在 C-25 陈述（`previewDocument.ts`、W-05、W-09、G-UNIT/G-CLIENT 均只引用 ID）；跨 feature 引用例外仅在 C-13 枚举（D-07 只述否因）；导航登记规则仅在 C-27；落库参数构造规则仅在 C-28；派生方法与完成定义仅在 G-UNIT (b)(c)；次序约束仅在 C-12（W-03 引用）。进度账本 15 条工作项声明均 ≤2 句。
- 判定强度：G-UNIT/G-CLIENT 的代理对象列覆盖本轮新增的 C-27、C-28；C-25 的证据由「文本存在性」升级为「解析后位置不变量」，但文档中仍如实声明其**不构成** CSP 实际阻断的行为证明（矩阵说明 2、R-03、A-08 三处措辞一致）；C-12 新增的次序子约束**无自动化门禁**，已在矩阵说明 4 与 A-04 显式登记，未被夸大为有门禁覆盖。
- **遗留缺口（如实记录，非本轮可闭合）**：本机仍无 Wasp CLI 与已安装依赖，故本轮同样**未能**执行任何门禁，亦未能对每轮必跑门禁完成「注入—变红—还原」实证；该义务归 W-13（本轮已按 R4-F08 扩为三条门禁逐条适用），风险登记于 R-02。

### 终止判定

- review 中存在 p1 finding（R4-F01），其处置为采纳（非 disputed）→ 按 additional task 2 终止判定第一分支：**未收敛**，以 `Please execute prompt/ai-html-animation.md Task 1 additional task 1.` 启动独立复审轮。本轮须经独立复核的重点：R4-F02 采纳的 `DOMParser` 机制是否引入新的环境依赖问题（客户端 `DOMParser` 与 G-UNIT 回退路径的 jsdom 前提）、新增条款 C-27/C-28 与 W-14/W-15 的映射完整性、R4-F07 「不降级」判断的合理性、以及 R4-F09/F10/F11 三条 p3 就地修正是否越过「禁止为 p3 扩写正文」的边界。

---

## design-round 5

评审对象：`docs/ai-html-animation.md`（进度账本 `round: 0/20`，含 design-round 4 修订）；评审输入：`docs/ai-html-animation-review.md`（S-01~S-05 + F-01~F-11，其中 p1×4、p2×5、p3×2）。

### 本轮修改的条款 ID 列表

- **修改**：C-02（schema 提升为 `src/ai-animation/inputSchema.ts` 的具名导出，禁止就地内联）、C-03、C-05、C-10（各补常量定义处 `src/ai-animation/constants.ts`）、C-12（删去 credit-gating 枚举取值的复述，改为引用 C-13）、C-16（`sandbox` token 集合改为**恰好等于** `{allow-scripts}` 的封闭枚举 + 显式禁止 token 清单）、C-21（基线由 `file:line` 改为「文件 → 命中内容」集合，禁止行号参与比对）、C-24（确定性核心枚举补 `constants.ts`、`inputSchema.ts`）、C-25（CSP 策略串补 `form-action 'none'`）、C-27（入口目标显式为 `routes.AiAnimationRoute.to`）。
- **新增**：无新增条款。
- 连带同步（非条款权威定义处，仅引用/记账）：完成纪律**新增 G-GUARD**（C-23 的 `eslint-disable` 与删除/跳过测试）与 **G-WIRING**（生产调用点↔确定性核心/canonical 实现的链接），修改 G-ENV (b)(c)、G-COMPILE (b)(c)、G-UNIT (a)(b)(c) 与代理对象列、G-CLIENT (c)、「权威源提醒」段；进度账本**新增 W-16**（`constants.ts` + `inputSchema.ts` 及单测）、**W-17**（G-WIRING 脚本实现与逐项判别力实证），修改 W-03/W-04/W-06/W-07/W-13/W-15 的证据引用列；术语表补 `User.htmlAnimations`、`AiAnimationRoute`、`AiAnimationPage`、`ai-animation.wasp.ts`、`constants.ts`、`generateHtmlAnimationInputSchema`，并删去三常量的取值复述；决策记录 D-03 改为引用 C-05 而非复述取值；追溯矩阵 C-02/C-03/C-04/C-05/C-08/C-10/C-11/C-13/C-14/C-15/C-19/C-23/C-24/C-28 行与说明 1/3；§1 测试能力条补证据强度声明；风险 R-01；验收 A-06/A-07；Backlog B-01 重写、B-03~B-07 去叙事、新增 B-08/B-09。

### 结构违规（无条件修复）

| ID | 处置 | 落点 |
|----|------|------|
| S-01 | 已修复 | C-12 改为「`isUserSubscribed`（谓词定义见 C-13）」；术语表 `isUserSubscribed` 行改为「谓词取值定义见 C-13」。枚举取值现仅存于 C-13 与 §1 的现状锚点（后者是代码事实陈述，非约束定义）。 |
| S-02 | 已修复 | 术语表三常量行改为「取值见 C-05/C-03/C-10，定义于 `constants.ts`」；顺带修复同类复述 D-03（决策记录复述 `ANIMATION_MODEL` 取值）与 B-08 措辞。 |
| S-03 | 已修复 | B-03/B-04/B-06/B-07 去除「裁决登记」「因对账规则降级为 p3」等叙事，仅保留 `Rj-Fxx` 稳定 ID；一并处理同类的 B-05 与 B-01（review 未点名，但同一规则统一适用）。B-04 的「建议人工优先处置」保留——它是给人工处置者的优先级标注，非过程叙事。 |
| S-04 | 已修复 | 矩阵 C-02 行门禁改为 `G-UNIT（边界判定）、G-WIRING、G-COMPILE`，C-04 行改为 `G-WIRING、G-COMPILE`；同时把 C-02 写入 G-UNIT 的 (a) 适用列（因 W-16 使其可被纯单测判定），C-04 不写入 G-UNIT（其无纯逻辑可测，改由 G-WIRING 承担）。矩阵与纪律表恢复一致。 |
| S-05 | 已修复 | 矩阵 C-24 行实现工作项改为 `W-05、W-06、W-07、W-15、W-16`（去除 W-04、W-08），与 C-24 本轮扩充后的 7 模块穷举一一对应。 |

### 逐条裁决（按 severity 高→低）

| ID | severity | 主张摘要 | 位置锚点 | 裁决 | 证据 / 理由 | 修改落点 | 复提计数 |
|----|----------|----------|----------|------|-------------|----------|----------|
| R5-F01 | p1 | C-02、C-04 无具备判别力的门禁（tsc 无法区分「已校验/未校验」「经适配器/内联 `new OpenAI`」），且被指派的测试工作项不覆盖二者。 | C-02、C-04；矩阵 C-02/C-04 行；G-UNIT (a) | 采纳 | 属实且与 S-04 同源。亲验：`tsconfig.*` 的类型检查对「是否调用 `ensureArgsSchemaOrThrowHttpError`」「客户端在何处构造」均无判别力；原 C-02 的 schema 内联在 action 中，连纯单测的挂载点都不存在。修法分两半：**可纯测的部分**——把 schema 提取为 `inputSchema.ts` 具名导出、三常量提取为 `constants.ts`，由新工作项 W-16 以表驱动边界值单测覆盖（G-UNIT 因此可正当地把 C-02 纳入 (a)）；**不可纯测的部分**（调用点是否真的用了它、是否内联 `new OpenAI`）——新增结构门禁 G-WIRING 承担，见 R5-F02。 | C-02、C-03、C-05、C-10、C-24；G-UNIT (a)(b)(c) 与代理对象列；新增 G-WIRING；新增 W-16、W-17；矩阵 C-02/C-03/C-04/C-05/C-10/C-24 行 | 0 |
| R5-F02 | p1 | 「纯函数被测」与「生产路径确实调用该纯函数」之间无任何门禁：把 `ownedAnimationsQueryArgs` 换成硬编码 `findMany({where:{}})` 可通过全部现有门禁，而 Task 1 正文 3 的归属过滤在生产路径上零覆盖。 | 矩阵说明 3；C-14、C-28；G-UNIT | 采纳 | 属实且为本轮最重缺陷。亲验反例成立：G-UNIT 只加载纯模块，G-COMPILE 只判类型，G-CLIENT 走 mock，三者对调用点写法均无判别力。处置：新增**触发式**门禁 G-WIRING，以退出码判定的 `node tools/check-wiring.mjs` 对两个 `operations.ts` 做 7 项独立检查（`findMany` 实参来源、`$transaction` 元素来源与禁止字面 create/update、禁 `new OpenAI(`、禁 `SubscriptionStatus` 字面比较、必须经 `ensureArgsSchemaOrThrowHttpError(generateHtmlAnimationInputSchema, …)`、禁 `=== "length"` 字面比较、禁 `prisma.<model>.` 直连）。按完成纪律要求显式声明其代理对象为**文本/结构**，并在矩阵说明 3 写明它只证明调用点链接、不构成 R-01 所缺的运行时行为证据；其自身判别力由 W-17 逐检查项的「注入—变红—还原」实证支撑。 | 新增 G-WIRING、W-17；矩阵 C-02/C-04/C-08/C-11/C-13/C-14/C-15/C-19/C-28 行与说明 3；W-03/W-04/W-06/W-07/W-15 证据引用；R-01、A-06 | 0 |
| R5-F03 | p1 | C-16 的「可另加与隔离不冲突项」是开放式许可，按字面可引入 `allow-popups-to-escape-sandbox`、`allow-top-navigation*`、`allow-forms` 等破坏 Task 1 正文 2 隔离要求的 token；C-25 的 CSP 缺 `form-action`。 | C-16、C-25 | 采纳 | 属实。「与隔离不冲突」不是可判定谓词，实现轮据其自判必然分歧；且 review 列举的 token 确能实质破坏隔离（弹窗脱离沙箱继承、劫持顶层导航、表单外发）。`form-action` 部分亦经核对：该指令**不**回退到 `default-src`，故原策略串对表单提交零阻断，而 meta 交付的 CSP 中 `form-action` 是被支持的指令。处置：C-16 改为封闭枚举（token 集合**恰好等于** `{allow-scripts}`）+ 显式禁止清单 + 「确需增补必须先修订本条」；C-25 策略串补 `form-action 'none'` 并注明其不回退的成因。G-CLIENT (c) 同步把「子集包含断言代替集合相等断言」列为无效证据（否则多余 token 不会被发现）。 | C-16、C-25；G-CLIENT (c) | 0 |
| R5-F04 | p1 | A-06 把跨用户隔离验收标注为「需真实 `OPENAI_API_KEY`」，致该安全要求在公开面试环境下实际零验证；且与项目原则 4「不引入需付费凭据才能验证的路径」冲突。 | A-06；R-01；B-01 | 采纳 | 属实：`HtmlAnimation` 行的来源与验收对象无关，跨用户隔离只需**存在**两个用户各自的记录，不需要它们由真实生成路径产生。亲验可行性：`src/auth/auth.wasp.ts` 已启用 `email` 方法（开发环境 Dummy provider），故两个账号可经登录 UI 注册；`src/server/scripts/dbSeeds.ts` 的 `seedMockUsers` 已有直接 `prismaClient.user.create` 先例，故经 `wasp db studio` 或种子脚本直接插 `HtmlAnimation` 行是模板内既有手法。A-07 的原子性**确实**须观测真实生成路径的提交结果，故其密钥依赖保留、不一并放宽。 | A-06（重写为无密钥人工验收三步）、A-07（限定密钥依赖成因）、R-01、B-01（重新划定收益范围：seam 仅服务 A-07） | 0 |
| R5-F05 | p2 | G-COMPILE 的两条回退命令均不可用：`tsc -b` 因 `tsconfig.wasp.json` 无 `composite` 必以 TS6306 失败；`tsconfig.src.json` 的 `exclude` 含 `**/*.wasp.ts`，不覆盖 C-19/C-27。 | G-COMPILE (b) | 采纳 | 亲验属实：`template/app/tsconfig.wasp.json` 无 `composite` 字段且自带 `noEmit`；`tsconfig.src.json` 的 `exclude` 确含 `**/*.wasp.ts`。处置：回退路径改为**两条命令均须退出码 0**（`-p tsconfig.src.json` 与 `-p tsconfig.wasp.json`），并在 (b) 写明各自覆盖范围与「缺一不可」的成因；**禁止** `tsc -b` 作为本体并说明其必然失败；(c) 增列「只跑回退路径的其中一条命令」与「以必然失败的 `tsc -b` 充当 C-19/C-27 违规证据」为无效证据。W-13 证据引用相应改为「G-COMPILE 本体与回退路径**每条**命令的实跑退出码」。 | G-COMPILE (b)(c)；W-13 证据引用 | 0 |
| R5-F06 | p2 | 术语表缺本能力多个 canonical 键名（路由名/路径、页面组件、`User` 关系字段、常量定义文件），致 C-27 的门禁断言无唯一目标。 | 术语与键名表；C-27 | 采纳 | 属实：C-27 要求「入口目标取自 `routes`」而路由名从未在文档中固定，G-CLIENT 的导航常量断言因此无确定断言对象；`User` 侧关系字段名同理（`schema.prisma` 已有 `gptResponses GptResponse[]` 先例可循）。处置：术语表补 `AiAnimationRoute`（路径 `/ai-animation`）、`AiAnimationPage`、`ai-animation.wasp.ts`、`User.htmlAnimations`、`constants.ts`、`generateHtmlAnimationInputSchema` 六行，并为既有行补定义文件路径；C-27 显式写出 `routes.AiAnimationRoute.to`。与 S-02 的删除同处一表，方向相反但不冲突：术语表登记**标识符与出处**，取值约束留在条款。 | 术语与键名表；C-27 | 0 |
| R5-F07 | p2 | C-23 禁止的四类绕过手段中，`eslint-disable` 与「删除/跳过测试、放宽断言」无任何门禁覆盖；矩阵却把 C-23 记为已由 G-LINT/G-PRETTIER 覆盖。 | C-23；G-LINT (b)；矩阵 C-23 行 | 采纳 | 亲验属实：`eslint.config.js` 全文无 `linterOptions.reportUnusedDisableDirectives`，ESLint 对**已生效**的 disable 指令默认不报告，故 `npm run lint` 对该手段判别力为**零**；模板既有 4 处 `eslint-disable-next-line`（`src/auth/auth.wasp.ts`）说明该写法在本仓库是活跃手法而非假想风险。处置：新增**每轮必跑**门禁 G-GUARD，三条以「无匹配」判定的命令分别覆盖「新增行引入 `eslint-disable`」「删除既有 `*.test.*` 文件」「用例内 `.skip/.only/.todo/xit/xdescribe`」；「放宽断言」不新设门禁，改由 G-UNIT (c) 明文承担（被放宽的断言必然使 mutation check / 预言机阳性对照失效），并在其 (c) 增列「就地调整期望值使失败用例转绿」。矩阵 C-23 行与说明 1 改为四手段↔门禁一一对应。G-GUARD 作为新增的每轮必跑门禁，其「注入—变红—还原」实证义务已并入 W-13 与「权威源提醒」段。 | 新增 G-GUARD；G-UNIT (c) 与 (a)（纳入 C-23）；W-13 证据引用；「权威源提醒」段；矩阵 C-23 行与说明 1 | 0 |
| R5-F08 | p2 | §1 把取自 Wasp 0.24 文档的测试能力结论断言为模板 `^0.25.0` 的事实，违反「未经亲自验证的内容不得陈述为事实」。 | §1 测试能力条 | 采纳 | 属实：文档站当前最高只发布 0.24，而模板声明 `^0.25.0`，本机无 Wasp CLI 故无法实证。该推定支撑着 G-CLIENT 的 mock 方案与 R-01 的「无自动化门禁」判断，若 0.25 引入 server 端测试则结论链需重估。处置：在该条前置**证据强度声明**（推定来源、未实证、若不成立须重估的下游项），并把实证义务显式挂到 W-13 第 (4) 项（`wasp version` 输出、`wasp test client run` 退出码、`wasp/client/test` 实际导出面）。不删原结论——它仍是当前可得的最佳依据，只是降级为推定。 | §1 测试能力条；W-13 证据引用 | 0 |
| R5-F09 | p2 | G-ENV 的基线比对带行号（`grep -rE ... ` 与 C-21 的 `file:line` 枚举），无关改动导致行号漂移即产生假红。 | G-ENV (b)；C-21 | 采纳 | 属实：C-21 原文枚举 6 处 `file:line`，而 `src/env.ts`、两个 webhook 文件的任意上游改动都会移动行号，使门禁在无 C-21 违规时变红——假红会训练执行者忽略该门禁，等于变相削弱。处置：C-21 基线改为「文件 → 命中内容」集合（含每文件命中数与性质），比对判据改为「文件路径 + 命中行文本（去首尾空白）」的集合相等；G-ENV (b) 的命令去掉 `-n` 并写明输出为「文件:命中内容」，(c) 增列「以行号参与比对」为无效证据（行号漂移的失败不构成 C-21 违规证据，反之亦然）。 | C-21；G-ENV (b)(c) | 0 |
| R5-F10 | p3 | C-09/C-10 的字节上限相对 C-05 选定的模型不可达（`gpt-4o` 输出上限 16,384 tokens ≈ 65 KB < 100 KB），实际由 C-08 先行拦截。 | C-09、C-10；§1 OpenAI 能力条 | 采纳（登记 Backlog B-08，不改条款、不扩写正文） | 推算成立。但这是**观察**而非缺陷：C-09 不产生错误行为，只是其失败分支在当前模型下不可达；C-05 是单一切换点，换用更大输出上限的模型后该上限即成为有效防线（R-04 已登记模型变动风险）。review 的建议修法是在 C-09 附一句资料性说明——那正是「为 p3 扩写正文」，本轮协议明令禁止。故按 p3 处置规则登记 Backlog B-08，含「防御性定位」与「按模型上限推导取值」两条备选，交人工。 | Backlog 新增 B-08 | 0 |
| R5-F11 | p3 | C-28 未规定落库参数经 `context.entities` 还是 `prisma` 实体化，可能架空 C-19 的 `entities` 声明。 | C-28；C-19 | 部分采纳（门禁落点采纳，条款文字落点登记 Backlog B-09） | 主张的风险属实且有先例：`demo-ai-app/operations.ts` 同时出现 `context.entities.GptResponse.create`/`context.entities.User.update`（:59/:78）与直接 `prisma.$transaction`（:96），实现轮照抄时确有可能把实体访问也写成直连 `prisma`，从而使 C-19 声明的 `entities` 名存实亡。但 review 建议的修法是**在 C-28 增补条款文字**，属为 p3 扩写正文，被本轮协议禁止。故取可在**不扩写正文**的前提下闭合风险的落点：把该约束写成 G-WIRING 的检查项 (7)（`operations.ts` 内禁止 `prisma.htmlAnimation.` / `prisma.user.`），并在 G-WIRING (a) 与矩阵 C-19 行标注其为 C-19 `entities` 声明有效性的判据；条款文字化的部分登记 Backlog B-09 交人工。此处显式记录该拆分，供下一轮复核是否越界。 | G-WIRING (a)(b)；矩阵 C-19/C-28 行；Backlog 新增 B-09 | 0 |

### 对账（依据裁决记录）

- **复提核查**：逐条比对 design-round 1（R1-F01~F04）、2（R2-F01~F03）、3（R3-F01~F11）、4（R4-F01~F11）的主张与锚点。与既有裁决主题最接近的三条经核对**均非复提**：
  - R5-F05 锚 G-COMPILE (b)，而该字段的当前文本正是 R4-F05 采纳后新写入的；R5-F05 主张的是「新写入的两条回退命令本身不可用」，针对新文本，是新主张。
  - R5-F02 与 R3-F01/R4-F01 同涉「门禁判别力」这一主题，但前两者分别主张「无工作项负责建立门禁环境」与「回退路径措辞强于证据」，R5-F02 主张的是「调用点链接维度整体无门禁」——锚点与失效模式均不同。
  - R5-F04 与 R1-F02（离线替身 seam）同涉 A-06/A-07 的密钥依赖，但 R1-F02 的主张是「引入 seam 以自动化」（当时裁决为登记 Backlog B-01），R5-F04 的主张是「A-06 根本不需要密钥，标注本身错误」——是对既有标注正确性的新主张，不是对 B-01 决定的复议。
  - **11 条复提计数均为 0**；无复提计数达 2 者；本轮无新增 disputed 项，争议项小节保持为空。
- **p2 → p3 降级规则核查**（规则：p2 锚定的条款在上一轮评审时已存在且未在上一轮裁决中修改 → 降级）。design-round 4 修改的条款为 C-12、C-13、C-22、C-24、C-25，新增 C-27、C-28。逐条核查 5 条 p2：
  - R5-F05 锚 G-COMPILE (b) —— 完成纪律条目字段，**非规范性条款**，规则按字面不适用（R3-F06、R3-F07、R4-F05 先例）→ **不降级**。
  - R5-F07 锚 C-23、G-LINT (b) 与矩阵 C-23 行 —— 主张实质是**门禁覆盖缺失**（属审查维度 5 的完成纪律质量缺陷），落点在纪律表与矩阵而非 C-23 条文；C-23 本身不需改动 → 规则不适用，**不降级**。
  - R5-F08 锚 §1 —— 背景与现状小节，非条款 → **不降级**。
  - R5-F09 锚 G-ENV (b) 与 C-21 —— 主要落点是纪律条目字段；C-21 虽为既有且未在 round 4 修改，但该 finding 的失效模式是「门禁产生假红」（纪律质量），条款文本只是被连带修正的基线载体 → 按主落点判定，**不降级**。
  - R5-F06 锚术语与键名表 —— 非条款；且其触发源是 round 4 **新增**的 C-27（「入口目标取自 `routes`」缺唯一断言目标），属新文本产生的缺口（R4-F07 先例的同类判断）→ **不降级**。
  - 结论：本轮无 p2 被降级为 p3。该判断连同上一轮 R4-F07 的同类判断，列为下一轮须独立复核的项。
- **p3 处置与「禁止为 p3 扩写正文」的边界**：两条 p3 均**未**在正文新增任何条款或说明句。R5-F10 全额落 Backlog B-08。R5-F11 做了拆分——风险闭合部分落在 G-WIRING 的检查项（完成纪律，非正文），条款文字化部分落 Backlog B-09。该拆分的依据是：G-WIRING 因 R5-F02（p1）本就要新建，其检查项集合是 p1 处置的一部分，追加一项不构成为 p3 单独扩写；且 C-28 与 C-19 的正文一字未动。此处显式记录，供下一轮判定是否越界。
- **severity 未被规避**：4 条 p1（R5-F01~F04）全部按原 severity 采纳并落文档，无一被降级或置为 disputed；5 条 p2 全部采纳。本轮无驳回项，故不涉及「驳回须附代码/规范证据」的举证。
- Backlog 变动：B-01 重写（去叙事 + 按 R5-F04 重新划定收益范围）；B-03~B-07 去叙事（S-03）；新增 B-08、B-09。B-04 仍标注建议人工优先处置。

### 入口自检

修订后已执行入口自检（结构 + 语义），结论如下（按 R3 的 S-01 裁决，**不写回设计文档**）：

- 结构：头部四小节 + 正文七小节齐备；`grep -n "design-round\|本轮\|上一轮" docs/ai-html-animation.md` 零命中，文档内无裁决/轮次叙事；Backlog 经 S-03 处置后仅保留 `Rj-Fxx` 稳定 ID 形式的跨轮溯源。
- ID 唯一性与可解析（机检）：条款 C-01~C-28 各定义一次、无缺号；工作项 W-01~W-17 各定义一次；门禁 9 条（G-LINT、G-PRETTIER、G-ENV、G-GUARD、G-COMPILE、G-UNIT、G-CLIENT、G-WIRING、G-SYNC）各定义一次；A-01~A-09、R-01~R-04、B-01~B-09、D-01~D-07 的全部引用均可解析，**无悬空 ID**（脚本对 C/W/G/A/R/B/D 六类前缀做「引用集 − 定义集」差集，结果为空）。
- 覆盖：追溯矩阵 28 行，与条款集合**双向**一一对应（无缺行、无非条款行）；每条行为变更条款均同时映射 ≥1 实现工作项与 ≥1 测试工作项——本轮消除的空映射为 C-04（→ 测试项 W-17），新纳入 G-UNIT (a) 的 C-02 由 W-16 承担测试项；非行为条款 C-20~C-23 的豁免理由仍集中在说明 1，且 C-23 已改为四手段↔门禁一一对应的明细。
- 单一事实源：credit-gating 谓词取值仅在 C-13（S-01）；三常量取值仅在 C-03/C-05/C-10（S-02，含 D-03 与术语表的连带修正）；`sandbox` token 集合仅在 C-16；CSP 策略串仅在 C-25；`process.env` 基线仅在 C-21；调用点链接判据仅在 G-WIRING (b)；派生方法与完成定义仅在 G-UNIT (b)(c)。
- 判定强度与代理对象：两条新门禁均按规范声明代理对象——G-GUARD、G-WIRING 均为**文本/结构**，且在 G-WIRING (c) 与矩阵说明 3 中明文声明它不构成 C-14 的 DB 级隔离或 C-11 的事务提交语义证据（R-01 的缺口未被夸大为已闭合）。C-23 的「放宽断言」一类被明确归给 G-UNIT (c) 的 mutation check，是**行为**判据而非文本代理，已在说明 1 写明。
- **遗留缺口（如实记录，非本轮可闭合）**：本机仍无 Wasp CLI 与已安装依赖，本轮同样**未能**执行任何门禁，亦未能对每轮必跑门禁完成「注入—变红—还原」实证；该义务归 W-13（本轮按 R5-F07 扩为 G-LINT/G-PRETTIER/G-ENV/G-GUARD 四条逐条适用，按 R5-F05/F08 扩充 G-COMPILE 每条命令的退出码与 Wasp 版本能力三项实证），G-WIRING 自身的逐检查项实证归 W-17，风险登记于 R-02。

### 终止判定

- review 中存在 p1 finding（R5-F01~F04），其处置均为采纳（无一为 disputed）→ 按 additional task 2 终止判定第一分支：**未收敛**，以 `Please execute prompt/ai-html-animation.md Task 1 additional task 1.` 启动独立复审轮。下一轮须经独立复核的重点：(1) 新增门禁 G-WIRING 的 7 个检查项是否真的可由一份 `node` 脚本以退出码判定实现，其无效证据界定是否堵住了「换一种写法绕过正则/AST 匹配」的退路；(2) G-GUARD 的 `git diff … HEAD` 基线选取在实现循环多轮提交后是否仍成立；(3) C-16 改为封闭 token 枚举后，是否与 C-18/W-08 的任何前端交互需求冲突；(4) A-06 的无密钥人工验收三步是否真的可在模板现状下走通（尤其 Dummy 邮件 provider 的注册流程）；(5) 本轮「无 p2 降级」与 R5-F11 拆分处置是否越过对账规则与「禁止为 p3 扩写正文」的边界。

---

## design-round 6

评审对象：`docs/ai-html-animation.md`（进度账本 `round: 0/20`，条款 C-01~C-28）；评审输入：`docs/ai-html-animation-review.md`（S-01~S-05 + F-01~F-11）。全部 finding 的代码事实在裁决前逐条亲验（`demo-ai-app/operations.ts`、`user/AccountPage.tsx`、`schema.prisma`、`tools/dope.sh`、`grep -rE "process\.env" template/app/src`、`git log`/`git status`）。

**本轮修改的条款 ID**：C-06、C-07、C-08、C-09、C-11、C-13、C-21、C-24、C-25、C-28（后者仅改为引用 C-11 的判据，不再自带「不多不少」表述）；**新增** C-29、C-30、C-31、C-32、C-33、C-34、C-35、C-36、C-37、C-38、C-39、C-40（ID 续接不复用）。

**非条款落点**：进度账本表头与全部行（新增「关闭轮次」列）、W-04、W-05、W-06、W-12、W-13、W-15、W-16、W-17 的声明/证据引用、新增 W-18；完成纪律「环境前置」段与 G-GUARD (b)(c)、G-COMPILE (a)、G-UNIT (a)(b)、G-CLIENT (a)、G-WIRING (a)(b)(c)、G-SYNC (a)；§1 派生项目差量条与订阅判定条；D-04、D-07 的条款引用；术语与键名表（新增 `prompt.ts`、`ANIMATION_SYSTEM_PROMPT` 两行）；追溯矩阵 C-06/C-13/C-14/C-15/C-24 行 + 新增 12 行 + 说明 1、2；R-01、R-02、R-03；A-03、A-04、A-05、A-06、A-08；Backlog B-06 的引用修正。

### 结构违规处置（无条件修复）

| ID | 处置 | 落点 |
|----|------|------|
| S-01 | 已修复 | 进度账本表头补「关闭轮次」列（规范要求「开启/关闭轮次」两个字段），W-01~W-18 全部行该列取 `—`（`round: 0`，尚无工作项关闭）。 |
| S-02 | 已修复 | 七处矩阵↔纪律 (a) 不一致全部消除：C-05、C-13、C-26、C-28、C-32、C-34 写入 G-COMPILE (a)（并写明其适用形态为「模块/导出符号/声明/调用点的端到端类型检查」）；C-15 写入 G-WIRING (a)；C-20、C-27 写入 G-SYNC (a)（限定为「其变更落在 C-22 的受影响产物枚举内」）。另经机检发现并修复两处同类残留：C-11 写入 G-WIRING (a)（矩阵 C-11 行本就列了 G-WIRING）；C-13 因其调用点义务已析出为 C-32，从 G-WIRING (a) 移出（矩阵 C-13 行同步只留 G-UNIT、G-COMPILE）。修复后以脚本对「矩阵门禁列 ↔ 纪律 (a) 条款集合」做双向差集，结果为空。 |
| S-03 | 已修复 | R-01/R-02/R-03 重写为仅引用 ID + 缺口成因，删除对 C-11/C-14/C-16/C-17/C-25 内容的复述；R-03 中「G-CLIENT 必须直接断言 `sandbox` 取值与 CSP meta 注入位置」这一**新增规范性要求**从风险条删除——该要求原已由 G-CLIENT (c) 的无效证据界定承载（「断言 DOM 里出现字符串而不检查 iframe 的 `sandbox` 取值…」「以子集包含断言代替集合相等断言」），故删除后无约束丢失。 |
| S-04 | 已修复 | A-06 的三步人工验收程序移出验收项，落为新条款 C-40（人工验收路径的唯一权威定义处），A-06 改为「按 C-40 规定的无密钥路径执行」。A-07 经复核不含程序性步骤（仅陈述密钥依赖成因），未改写。C-40 在矩阵中实现/测试工作项与门禁三列为空，豁免理由并入说明 1（规定的是人工验收路径本身，无可复跑判定方式，按完成纪律「无法给出可复跑判定方式的表述不得作为纪律条目」不设条目）。 |
| S-05 | 已修复 | 与 F-04 同源，一并处置：系统提示词析出为 `prompt.ts` 与新工作项 W-18（含 `prompt.test.ts`），矩阵 C-06 行的实现工作项改为「W-18（提示词常量）、W-04（适配器引用）」、测试工作项改为 W-18；W-04 的声明相应删去「系统提示词」。 |

### 逐条裁决（按 severity 高→低）

| ID | severity | 主张摘要 | 位置锚点 | 裁决 | 证据 / 理由 | 修改落点 | 复提计数 |
|----|----------|----------|----------|------|-------------|----------|----------|
| R6-F01 | p1 | G-WIRING 检查项 (3)「两文件内禁止 `new OpenAI(`」把 `demo-ai-app/operations.ts` 纳入扫描，而该文件第 18 行本就在模块顶层构造客户端，门禁自建立起即恒红。 | G-WIRING (b)(3) | 采纳（取 review 的选项 a） | 亲验属实：`demo-ai-app/operations.ts:18` 为模块顶层 `const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });`，恒红成立。选项 b（把 demo 也改成适配器）被否：C-04 的作用域是「业务代码（action）中禁止直接构造 SDK 客户端」，模块顶层常量不在其射程内，据此改写 demo 属超出 Task 1 范围的改动，且 `demo-ai-app/*` 在两派生项目均无 diff（§1），改它会平白扩大 G-SYNC 的爆炸半径。处置：检查项 (3) 收窄到 `src/ai-animation/operations.ts`，并在项内写明不扫描 demo 的成因；同时把「每个检查项自带扫描文件集合」提升为 G-WIRING (b) 的通则（方括号标注），(c) 增列「把某检查项施加到其方括号集合之外的文件」为无效证据。 | G-WIRING (b) 全部 7 项 + (c) | 0 |
| R6-F02 | p1 | 检查项 (2) 禁止 `HtmlAnimation.create(` / `User.update(` 字面构造，与检查项 (7) 要求的 `context.entities.HtmlAnimation.create(` 写法自相矛盾——合规写法本身含被禁子串。 | G-WIRING (b)(2)(7) | 采纳 | 亲验属实：`demo-ai-app/operations.ts:59,78` 的模板惯例写法 `context.entities.GptResponse.create(` / `context.entities.User.update(` 逐字包含 `GptResponse.create(` / `User.update(`；按 (2) 的字面实现，(7) 的合规写法必然触发 (2)，两项不可能同时为绿。处置：(2) 重写为「`context.entities.HtmlAnimation.create(...)` / `context.entities.User.update(...)` 的实参**必须**是对 `animationPersistencePlan(...)` 出参的属性访问，禁止对象字面量就地构造」——判据从「标识符是否出现」改为「实参来源」，与 (7) 相容且仍闭合 C-28 的绕过路径；(2) 内与 (c) 各加一条明文禁止「以子串扫描实现本项」。 | G-WIRING (b)(2)、(c) | 0 |
| R6-F03 | p1 | C-11 用「字段至少含」（开放）而 C-28 用「不多不少」（封闭）自相矛盾；且 `userId`/`createdAt` 按模板惯例不会作为 `data` 键出现，导致 W-15 的「字段集合相等」单测无可判定的期望值。 | C-11、C-28、W-15 | 采纳 | 亲验属实：`schema.prisma` 的 `GptResponse` 中 `createdAt` 为 `@default(now())`、`userId` 由 `user User @relation(fields:[userId]…)` 承载，而 `demo-ai-app/operations.ts:60-62` 的 create `data` 实际只有 `{ user: { connect: { id } }, content }`——按 C-11 原文的「至少含 `userId`、`createdAt`」写单测，期望值与模板惯例直接冲突。处置：C-11 改为封闭枚举「`data` 键集合恰好等于 `{ user, prompt, html }`」，并写明 `user` 取 `{ connect: { id } }` 关系写法、`id`/`createdAt`/`userId` 及任何 Prisma 自动维护字段禁止出现在 `data` 中、封闭枚举禁止实现轮增补；C-28 删去自带的「不多不少」表述，改为「其 `data` 键集合按 C-11 判定」（单一事实源）；W-15 证据引用改为「`data` 键集合与 C-11 的封闭枚举相等」。 | C-11、C-28；W-15 证据引用 | 0 |
| R6-F04 | p1 | C-06（系统提示词）无可执行门禁载体：提示词按 W-04 落在 `animationLlm.ts`，而该文件不在 C-24 的确定性核心穷举内、必然 import `openai` 与密钥路径，G-UNIT 无法加载它，矩阵却把 C-06 的测试工作项记为 W-05。 | C-06；C-24；W-04；矩阵 C-06 行 | 采纳 | 属实且与 S-05 同源：`animationLlm.ts` 按 C-04 必须封装 SDK 调用，按 C-38/C-39 的可测性要求它不可能进入确定性核心，故 C-06 的文本断言在原结构下无处安放（W-05 覆盖的两个模块均不含提示词）。处置：提示词析出为具名导出 `ANIMATION_SYSTEM_PROMPT` 于新模块 `src/ai-animation/prompt.ts`（写入 C-06 与 C-24 的穷举）；新增工作项 W-18（常量 + `prompt.test.ts`，含删去禁外部资源指令后须变红的 mutation check）；G-UNIT (b) 增派生方法 (5)（配置规则 → 表驱动断言 + mutation check，并声明其为文本代理）、主路径用例清单补 `prompt.test.ts`；矩阵 C-06 行改指 W-18，说明 2 同步。 | C-06、C-24；新增 W-18；W-04 声明；G-UNIT (a)(b)；术语表两行；矩阵 C-06/C-24 行与说明 2 | 0 |
| R6-F05 | p1 | G-GUARD 的两条 `git diff … HEAD` 以 `HEAD` 为基线，实现循环每次提交后基线随之前移，已提交的违规从差异中消失，门禁此后恒绿；W-13 的「注入—变红—还原」实证在工作树未提交状态下必然成功，构成假阳性。 | G-GUARD (b)(1)(2)；W-13 证据引用 | 采纳 | 亲验属实：仓库仅一个提交 `22c2013` 且 `template/` 工作树干净，`git diff HEAD` 当前为空；实现循环按完成纪律会多轮提交，`HEAD` 前移后 (1)(2) 的判别力归零，而 W-13 的实证若只在未提交状态下做一次，恰好落在门禁仍有效的那一侧。处置：基线改为 W-13 (6) 登记的固定 `<BASELINE_SHA>` 字面量并明禁写成 `HEAD` 或任何随提交移动的引用；(c) 增列「以随 `HEAD` 移动的基线做比对」与「仅在注入未提交状态下做过一次变红实证」为无效证据；W-13 (1) 改为 G-GUARD 须在「注入未提交」与「注入已提交」两种状态下**各变红一次**，并新增 (6) 记录基线 SHA。 | G-GUARD (b)(c)；W-13 声明与证据引用 | 0 |
| R6-F06 | p2 | 「环境前置」只列了依赖与 Wasp CLI 缺失，未登记 `tools/dope.sh` 在 macOS 上强制要求 `gpatch` 与 GNU diffutils（本机两者均不满足），故 G-SYNC 的不可执行成因在文档中无锚点。 | 完成纪律「环境前置」；§1 派生项目差量条；R-02 | 采纳 | 亲验属实：`tools/dope.sh:11-13` 在 Darwin 分支把 `PATCH_CMD` 设为 `gpatch`，`:20-31` 断言 `patch`/`diff` 均为 GNU 实现否则 `exit 1`；本机 `command -v gpatch` 无输出、`diff --version` 为 Apple/FreeBSD diff，即 G-SYNC 当前**必然** `exit 1`。**不降级**：锚点为纪律条目字段与 §1，非规范性条款，对账降级规则按字面不适用（R3-F06、R4-F05、R5-F05 先例）。处置：§1 增记该代码事实与实测结论（附 `tools/dope.sh:11-13`、`:20-31` 锚点）；「环境前置」把缺失情形改为显式枚举并纳入 GNU patch/diffutils；W-13 证据引用新增 (5)（`gpatch --version` 与 `diff --version` 实跑输出）；R-02 改为引用「环境前置」的枚举并覆盖 G-SYNC 两派生半边。 | §1；完成纪律「环境前置」；W-13 证据引用；R-02 | 0 |
| R6-F07 | p2 | C-21 的基线枚举给出的 `src/env.ts` 命中示例 `// process.env.STRIPE_API_KEY` 在代码中不存在，按其执行「集合相等」比对必然失败。 | C-21 | 采纳 | 亲验属实：`grep -rE "process\.env" template/app/src` 的 6 处命中中，`src/env.ts` 的两处实际文本为 `// to validate \`process.env\` at server startup. Access the validated env vars` 与 `// with \`import { env } from 'wasp/server'\` instead of using \`process.env\` directly.`，无任何 `STRIPE_API_KEY` 字样。**不降级**：C-21 是上一轮（R5-F09）刚修改的条款，对账降级规则的前提「上一轮未修改」不成立。处置：把 6 行命中文本逐字列为代码块基线（路径相对 `template/app/` 表示），删除虚构示例，保留「文件路径 + 命中行文本（去首尾空白）集合相等」的比对判据并注明取自实跑输出。 | C-21 | 0 |
| R6-F08 | p2 | C-25 称 CSP「阻断一切外部/网络资源加载」，但 CSP 无导航限制指令，帧内 `meta refresh`/`location` 赋值/链接点击仍可使预览帧自身跳到外部 URL 并发出请求；绝对措辞未按写作规则 4 枚举例外。 | C-25；A-08；R-03 | 采纳 | 主张成立：`navigate-to` 已从 CSP 规范移除、`frame-src` 只约束嵌套帧，故 `default-src 'none'` 对帧自身导航无约束；而 C-16 的封闭 token 集合（不含 `allow-top-navigation*`/`allow-popups`）只保证宿主页面与新窗口不受影响，不阻止预览帧自身跳转。**不降级**：C-25 在上一轮（R5-F03）被修改（补 `form-action 'none'`），降级规则前提不成立。处置：C-25 的阻断范围限定为「外部资源加载」并显式枚举被排除的三类自身导航路径与成因，明禁据本条声称「不可能产生任何外部网络请求」；R-03 把该残余面登记为已知缺口 (2) 并给出接受理由与消除代价；A-08 同步改为引用式表述。 | C-25；R-03；A-08 | 0 |
| R6-F09 | p2 | C-25、C-13、C-07、C-24 四条各自承载 3~5 个独立约束，违反「每条原子、单一陈述」，致门禁与矩阵无法逐约束定位。 | C-25、C-13、C-07、C-24 | 部分采纳 | 主张对四个锚点成立，予以拆分：C-25→C-25（策略内容）/C-29（meta 位置）/C-30（插入机制）/C-31（注入侧与落库不改写）；C-13→C-13（唯一路径与 canonical 定义位置）/C-32（三个调用点的复用义务）/C-33（不适用范围枚举）/C-34（跨 feature 引用例外）；C-07→C-07（去围栏）/C-35（规范化规则）/C-36（判定与失败语义，并成为「生成失败语义」的唯一定义处，C-08/C-09 改为引用它）/C-37（落库文本）；C-24→C-24（确定性核心穷举）/C-38（无密钥/无网络可验证）/C-39（禁 `wasp/*` 运行时导入）。新 ID 一律续接、不复用。**部分**在于：finding 的修复验证标准写作「任一条款不含两个以上可独立验证的约束」——若按全集执行，C-02/C-12/C-16/C-19/C-22/C-27/C-28 等亦需拆，那是 p0 级的主干重写，而 finding 自身的建议修正只写「至少拆分 C-25 与 C-13」。故本轮把修复验证标准的作用域限定在其位置锚点列出的四条，其余条款的原子性不在本轮改动范围（如下一轮仍认为必要，须以新 finding 逐条给出锚点与后果）。连带修正：C-08/C-09「同 C-07 的失败语义」→ C-36；C-28 引用；D-04/D-07、§1、术语表、W-05/W-06/W-08/W-09/W-12/W-16/W-17 的条款引用；G-UNIT/G-CLIENT/G-COMPILE/G-WIRING 的 (a) 与 (b) 引用；矩阵新增 12 行并保持双向一致。 | C-07、C-13、C-24、C-25；新增 C-29~C-39；C-08、C-09、C-28；D-04、D-07；§1；术语表；G-COMPILE/G-UNIT/G-CLIENT/G-WIRING (a)(b)；矩阵 12 行 + 说明 1、2；A-03、A-04、A-05、A-08；B-06 引用 | 0 |
| R6-F10 | p3 | G-GUARD (b) 只说「三条命令均须以无匹配结束…以退出码判定」，未写明 `grep` 无匹配退出码为 1，执行者按「退出码 0 = 通过」直读会把通过判成失败。 | G-GUARD (b) | 采纳（并入 R6-F05 的 (b) 重写，不为 p3 单独扩写正文） | 主张成立（`grep` 无匹配退 1 是既定行为）。落点合并的依据与 R5-F11 先例一致：G-GUARD (b) 因 R6-F05（p1）本就要整段重写，重写时把三条命令写成 `! ( … | grep -qE "…" )` 形式并声明「均须以退出码 0 结束、判定只看退出码不看输出文本」，是 p1 处置的自然产物，未在正文（§1~§7）新增任何条款或说明句，Backlog 亦无新增。此处显式记录该边界判断，供下一轮复核是否越界。 | G-GUARD (b)（并入 R6-F05 落点） | 0 |
| R6-F11 | p3 | `generateHtmlAnimation` 的返回值契约仍未规定（仅在 Backlog B-05 中），W-08「生成后立即预览」与 W-09 的断言依赖该契约。 | C-11；W-08；B-05 | 驳回（复提，维持 R3-F09 原裁决） | 与 design-round 3 的 R3-F09 是同一主张、同一锚点、同一建议修法（「新增一条原子条款规定唯一返回形态」），当轮裁决为「采纳但登记 Backlog B-05，不为 p3 扩写正文」。本轮 finding 未提供任何新证据：亲验锚点自 round 3 以来未变——C-11 在 round 4/5 均未被修改（本轮 R6-F03 的修改发生在本裁决之后），W-08 自初稿以来未被任何一轮裁决改动，B-05 亦已逐字写明人工采纳时的落点（新增原子条款 + 术语表登记 + 矩阵映射 W-03/W-09）。按对账规则「重复主张且无新证据 → 首次复提援引原裁决驳回」，维持原处置；实现轮若确需该契约，按 additional task 3 第 3 条登记为计划外必要工作项。复提计数 0 → **1**（未达 2，不进争议项）。 | 无（B-05 保持原状） | 1 |

### 对账（依据裁决记录）

- **复提核查**：逐条比对 design-round 1~5 的全部主张与锚点。
  - **R6-F11 判定为复提**：与 R3-F09 主张、锚点、建议修法三者同一，且本轮未附新证据。按规则援引原裁决驳回，复提计数置 1。设计文档中 B-05 与 W-08 的相关文本自 round 3 以来未被任何裁决修改（本轮亦未改），故「锚定条款自上次裁决后未变」这一驳回前提经亲验成立。
  - 其余 10 条经核对**均非复提**，复提计数 0：R6-F01/F02 锚 G-WIRING (b) 的具体检查项，而该门禁是上一轮（R5-F02）**新建**的，两条主张针对新写入文本的内部矛盾与恒红，是新主张；R6-F05 锚 G-GUARD (b)，该门禁为上一轮（R5-F07）新建，且其基线选取正是 round 5 终止判定第 (2) 项列出的待复核点——由复审轮独立确认为缺陷，属该待复核项的闭合而非复提；R6-F03 与 R3/R4 涉及 C-11 的主张（当时争的是事务组成与 `animationPersistencePlan`）锚点相同但失效模式不同（本轮是「至少含」与「不多不少」的自相矛盾 + 期望值不可判定）；R6-F07 针对的是上一轮 R5-F09 新写入的基线枚举内容；R6-F08 针对的是上一轮 R5-F03 修改后的 C-25 措辞；R6-F04/F06/F09/F10 的锚点在既往裁决中从未被主张过。
  - 本轮无复提计数达 2 者；**争议项小节保持为空**。
- **p2 → p3 降级规则核查**（规则：p2 锚定的条款在上一轮评审时已存在且未在上一轮裁决中修改 → 降级）。design-round 5 修改/新增的条款为 C-02、C-03、C-05、C-09（未改，仅 Backlog）、C-10、C-16、C-21、C-24、C-25、C-27（引用）、新增无。逐条核查 4 条 p2：
  - R6-F06 锚「环境前置」与 §1 —— 完成纪律字段与背景小节，**非规范性条款**，规则按字面不适用 → **不降级**。
  - R6-F07 锚 C-21 —— C-21 正是上一轮 R5-F09 的修改落点，「上一轮未修改」前提不成立 → **不降级**。
  - R6-F08 锚 C-25 —— C-25 正是上一轮 R5-F03 的修改落点 → **不降级**。
  - R6-F09 锚 C-25、C-13、C-07、C-24 —— C-25 与 C-24 均在上一轮被修改；C-13、C-07 虽自 round 4 起未改，但该 finding 的四个锚点共享同一失效模式且不可分割处置（拆分是整体重构），按其主锚点判定 → **不降级**。
  - 结论：本轮无 p2 被降级为 p3。该判断（尤其 R6-F09 的「主锚点判定」）列为下一轮须独立复核的项。
- **p3 处置与「禁止为 p3 扩写正文」的边界**：两条 p3 均未在正文新增条款或说明句。R6-F10 并入 R6-F05 的 G-GUARD (b) 重写（完成纪律字段，非正文）；R6-F11 驳回，Backlog 无新增。本轮 Backlog 仅有一处 B-06 的条款引用随 C-07 拆分修正（C-07 → C-37），无新增、无删除，符合「只进不出」。
- **severity 未被规避**：5 条 p1（R6-F01~F05）全部按原 severity 采纳并落文档，无一降级或置 disputed；4 条 p2 中 3 条全额采纳、1 条（R6-F09）部分采纳且已在裁决栏写明「部分」的确切边界与理由；唯一驳回项 R6-F11 为 p3，其驳回依据是原裁决 + 锚点未变的亲验，非 severity 调整。
- **结构违规**：S-01~S-05 全部无条件修复，另经机检自查发现并修复两处 review 未列出的同类矩阵↔纪律不一致（见 S-02 落点）。

### 入口自检

修订后已执行入口自检（结构 + 语义），结论如下（不写回设计文档）：

- 结构：头部四小节 + 正文七小节齐备；进度账本字段经 S-01 补齐为「稳定 ID / 状态 / 声明 / 证据引用 / 开启轮次 / 关闭轮次 / 复开计数」七项；文档内无裁决/轮次叙事（`grep -n "裁决\|复审\|finding\|F-0"` 仅命中完成纪律变更协议中「引用裁决记录 ID」这一规范要求本身）。
- ID 唯一性与可解析（机检脚本）：条款 C-01~C-40 各定义一次、无缺号、无重号；工作项 W-01~W-18 各定义一次；门禁 9 条各定义一次；C/W/G/A/R/B/D 六类前缀的「引用集 − 定义集」差集均为空，**无悬空 ID**。
- 覆盖（机检）：追溯矩阵 40 行，与条款集合**双向**一一对应；「矩阵门禁列 ↔ 纪律 (a) 条款集合」双向差集为空（S-02 的机检判据）；每条行为变更条款均同时映射 ≥1 实现工作项与 ≥1 测试工作项，空映射者仅 C-20/C-21/C-22/C-23/C-34/C-40 六条，豁免理由集中在说明 1（前四条沿用既有豁免，C-34 为依赖边界约束、C-40 为人工验收路径，本轮新写入说明 1）；全部 18 个工作项均在矩阵中出现。
- 单一事实源：本轮拆分后新增的唯一定义处——CSP meta 位置仅在 C-29、插入机制仅在 C-30、注入侧仅在 C-31、调用点复用义务仅在 C-32、不适用范围仅在 C-33、跨 feature 引用例外仅在 C-34、规范化规则仅在 C-35、生成失败语义仅在 C-36、落库文本仅在 C-37、可测性与导入约束仅在 C-38/C-39、人工验收路径仅在 C-40；`data` 键集合仅在 C-11（C-28 改为引用）；`process.env` 基线仅在 C-21。原引用点（C-08/C-09/D-04/D-07/§1/术语表/工作项/门禁/矩阵/风险/验收）已全部改为 ID 引用，未留复述。
- 判定强度与代理对象：新增的 C-29~C-31 沿用 C-25 的代理对象声明（文本/结构，缺口在 R-03）；C-06 的新载体 W-18 在 G-UNIT (b)(5) 明确声明为**文本代理**、不构成「无外部资源」的行为证明；C-40 明确无门禁、由 A-06 承载，缺口归 R-01；G-WIRING 的每检查项扫描集合与「不构成运行时行为证据」的声明均保留。
- **遗留缺口（如实记录，非本轮可闭合）**：本机仍无 Wasp CLI、无已安装依赖，且本轮新查明缺 `gpatch`、`diff` 非 GNU（R6-F06），故仍**未能**执行任何门禁，亦未能完成任何「注入—变红—还原」实证；义务归 W-13（本轮扩为 6 项，含 G-GUARD 双状态实证与基线 SHA 登记）与 W-17（G-WIRING 逐检查项，含新检查项 (2) 的正反例各一次），风险登记于 R-02。

### 终止判定

- review 中存在 p1 finding（R6-F01~F05），其处置均为采纳（无一为 disputed）→ 按 additional task 2 终止判定第一分支：**未收敛**，以 `Please execute prompt/ai-html-animation.md Task 1 additional task 1.` 启动独立复审轮。下一轮须经独立复核的重点：(1) 本轮把 C-25/C-13/C-07/C-24 拆为 16 条后，条款数达 40，是否出现新的引用断裂或「拆分过细导致约束分散」的可读性缺陷，以及 R6-F09「部分采纳」对修复验证标准作用域的限定是否越界；(2) G-WIRING 检查项 (2) 改判「实参来源」后，是否仍可由一份 `node` 脚本以 AST 稳定判定（属性访问 vs 对象字面量的识别边界）；(3) G-GUARD 固定基线 `<BASELINE_SHA>` 的登记与使用是否在实现循环中真的可操作（谁登记、门禁脚本如何读取、分支/rebase 后是否仍成立）；(4) C-11 的 `data` 封闭枚举 `{ user, prompt, html }` 是否与 W-01 将要写的 `HtmlAnimation` 模型定义（尤其是否需要 `updatedAt`）相容；(5) C-40 在矩阵中三列为空的豁免（说明 1）是否与「关键声明均有完成纪律条目覆盖」的入口自检要求冲突；(6) 本轮「无 p2 降级」与 R6-F10 并入 p1 落点的边界判断是否越过对账规则。

---

## design-round 7

评审对象：`docs/ai-html-animation.md`（进度账本 `round: 0/20`，条款 C-01~C-40）；评审输入：`docs/ai-html-animation-review.md`（S-01 + F-01~F-10）。全部 finding 的代码/工具事实在裁决前逐条亲验：`tools/dope.sh`（`:10-13` Darwin 强制 `gpatch`、`:136` `--merge`、`:195-200` 失败计数与 `exit 1`）、`opensaas-sh/tools/patch.sh` 与 `diff.sh`（前者先清空 `opensaas-sh/app`、后者先 `rm -rf app_diff` 再由派生树重生成）、`opensaas-sh/app_diff/src/client/components/NavBar/constants.ts.diff`（单 hunk `@@ -8,13 +8,14 @@`，其上下文含 C-27 插入点所在的连续行）、`template/app/src/payment/plans.ts`（59 行、零 import）、`template/app/src/analytics/stats.ts:41`、`template/app/src/demo-ai-app/operations.ts:59,66,78-85,87,96,102-105`、`grep -rn "SubscriptionStatus\.\(Active\|CancelAtPeriodEnd\)" template/app/src`（15 处逐处归属对账）。另在 `/tmp/gitenv7` 独立复现 F-01 的 git 判别力实验：无 ref 的 `git diff --exit-code` 在改动被 `git add` 或提交后返回 0（门禁转绿），固定基线形式返回 1。

**本轮修改的条款 ID**：C-24、C-33（各自枚举补齐）；**新增**：无（本轮无新条款，ID 计数仍为 C-01~C-40）。

**非条款落点**：完成纪律 G-ENV (b)(c)、G-SYNC (b)(c)(d)、G-UNIT (b)(c)(d)、G-CLIENT (c)(d)、G-COMPILE (c)(d)、G-WIRING (b)(c)（新增检查项 (8)）、「权威源提醒」段的每轮必跑集合；进度账本 W-10、W-13、W-17 的证据引用；§1 跨 feature 复用现状条（补 `analytics/stats.ts:41` 锚点）；追溯矩阵 C-32 行的门禁列；§7 R-03/R-04 与 A-01~A-09 全部重写（S-01）；Backlog 新增 B-10。

### 结构违规处置（无条件修复）

| ID | 处置 | 落点 |
|----|------|------|
| S-01 | 已修复 | §7 风险与验收：R-03/R-04 删去对 C-16/C-25/C-05/C-08 内容的复述，改为仅陈述缺口成因 + ID 引用；A-01~A-09 全部改写为纯条款 ID 引用，括注仅说明**证据形态**与**门禁覆盖状态**（如「无自动化门禁，见说明 4」「人工验收步骤，见 R-01」），不再复述被引条款的实体内容。修复后 §7 不再是任何条款的第二权威出处。 |

### 逐条裁决（按 severity 高→低）

| ID | severity | 主张摘要 | 位置锚点 | 裁决 | 证据 / 理由 | 修改落点 | 复提计数 |
|----|----------|----------|----------|------|-------------|----------|----------|
| R7-F01 | p1 | G-ENV (b) 的 `git diff --exit-code -- template/app/src/env.ts` 无 ref，只比工作树与索引，改动一经 `git add`/提交即恒绿；该门禁为每轮必跑，判别力实证也会假阳性。 | G-ENV (b)；W-13 证据 (1) | 采纳 | 亲验成立：`/tmp/gitenv7` 最小实验中，无 ref 形式在 `git add` 后退 0、提交后退 0；固定基线形式退 1。与 R6-F05 对 G-GUARD 的同类判定同源，故此处一并把「双状态实证」义务扩到 G-ENV。 | G-ENV (b) 拆为两条编号判据（(1) grep 基线比对、(2) 固定 `<BASELINE_SHA>` 的 `git diff --exit-code`，基线取 W-13 (6) 登记值并**以字面量出现**，禁 `HEAD`、禁省 ref）；(c) 增三条无效证据（移动基线/省 ref；仅未提交态的单次实证；以 (1) 的 grep 通过充当「不改 `src/env.ts`」子约束的证据）；W-13 (1) 的双状态实证义务由 G-GUARD 扩为 G-GUARD 与 G-ENV。 | 0 |
| R7-F02 | p1 | G-SYNC (b) 写成单趟「`patch.sh` 须退 0」，与 `dope.sh --merge` 的两趟工作流不符：`template/app` 一改，既有 `.diff` 必失配，首趟必非 0；且 `diff.sh` 由派生树重生成，未消解即重生成会把冲突标记固化进 `app_diff`；删除 `.diff` 可使 patch 静默转绿而无任何检测。 | G-SYNC (b)(c)；W-10 | 采纳 | 源码亲验成立：`dope.sh:136` 用 `--merge`（冲突写入派生文件而非中止）、`:195-200` 按失败计数 `exit 1`；`opensaas-sh/tools/patch.sh` 先清空 `opensaas-sh/app`、`diff.sh` 先 `rm -rf app_diff` 再由派生树重生成，故产物完全取决于派生树当前内容；C-23 与 G-GUARD (b)(2) 的删除检测正则仅覆盖 `\.test\.(ts\|tsx)$`，对 `.diff` 无覆盖。C-27 的导航新增项落在 `NavBar/constants.ts.diff` 唯一 hunk 的上下文内，冲突是必然而非可能。 | G-SYNC (b) 重写为「触发判定 → 首趟（允许非 0）→ 中间消解 + `diff.sh` 重生成 → 复跑四条判定（两个 `patch.sh` 退 0、冲突标记扫描、`--diff-filter=D` 删除检测）」；(c) 增三条无效证据（以首趟非 0 直接判不通过、删除/清空 `.diff` 转绿、未消解即重生成并宣称通过）；(d) 改为机械触发判定；W-10 证据引用改为按两趟序列逐步记录。 | 0 |
| R7-F03 | p2 | G-UNIT (b)(1) 要求的预言机「去围栏输出不含 `Content-Security-Policy` 文本」不是被测函数的不变量，而是对输入的假设：模型依 C-06 产出自带 CSP meta 的合法文档时，保真透传（C-37）会使该断言对正确实现判红。 | G-UNIT (b)(1)；C-07、C-31、C-37 | 采纳 | 主张成立且与 C-37 直接冲突：C-37 要求落库文本即 C-07 去围栏后的原始文本，去围栏不得改写正文；同段已要求生成器覆盖注释/脚本内字面量变体，同法扩展即触发假红。C-31 在落库侧要约束的是「不注入」，与「输出文本绝对形态」不是同一命题。 | G-UNIT (b)(1) 的预言机清单：删去无条件表述，改为保真不变量（输出与按 C-07 剥离围栏后的文本逐字相等 / 恒为输入的连续子串）+ 条件式不变量（对不含该文本的输入输出亦不含），并显式禁止写成无条件形式；C-31 的注入侧证据改由 `previewDocument.test.ts` 承担。 | 0 |
| R7-F04 | p2 | C-24 自称「穷举」确定性核心却遗漏 `payment/plans.ts`，使 C-38/C-39 对 `credits.ts` 的保证可经传递依赖绕开。 | C-24；C-13、C-26、C-38、C-39 | 采纳 | 亲验成立：`template/app/src/payment/plans.ts` 全文 59 行、**零 import**，而 C-13 要求在其中新增接受 `Pick<User,"subscriptionStatus">` 的谓词，`User` 来自 `wasp/entities`——`import type` 与 `import` 的分界正是 C-39 所管而此处无条款管辖；C-26 已要求 `credits.ts` 为纯模块，C-13 又要求 `credits.ts` 复用该谓词。 | C-24 的穷举列表补入 `payment/plans.ts`（限定范围为既有纯导出 + C-13 新增谓词，并显式规定 `User` 须以 `import type` 引入、说明其编译期擦除故不违 C-39）。矩阵 C-38/C-39 行的工作项列**已含** W-06，经核对无需改动（review 建议中该子项为既有状态）。 | 0 |
| R7-F05 | p2 | C-33 的不适用枚举遗漏 `analytics/stats.ts:41`，与 C-32 后半句的无作用域绝对禁止叠加后产生实施期歧义（可能被误收敛，或纳入 G-WIRING (4) 致恒红）。 | C-33；C-32、§1、G-WIRING (b)(4) | 采纳 | 亲验成立：`analytics/stats.ts:41` 的 `subscriptionStatus: SubscriptionStatus.Active` 位于 `context.entities.User.count({ where: … })` 内，上一行注释明示刻意排除已取消订阅，语义为统计口径而非 credit gating；全库 15 处命中中它是唯一无归属者。 | C-33 枚举追加该项及其否因，并加一句「本枚举与 C-32 调用点合并后须使全库扫描无余项」；§1 跨 feature 复用现状条补 `analytics/stats.ts:41` 锚点。裁决后复跑归属对账：stats.ts(1)/demo-ai-app(2)/两 webhook(10)/AccountPage(2) 共 15 处全部有归属。 | 0 |
| R7-F06 | p2 | C-13 的「credit 扣减只有一条实现路径」在 `demo-ai-app` 侧无任何门禁覆盖：G-WIRING (4) 只判谓词字面比较，(2) 的扫描集合只含 ai-animation。 | G-WIRING (b)(4)；C-13、C-32、W-17 | 采纳 | 亲验成立：`demo-ai-app/operations.ts:78-85` 的内联 `credits: { decrement: 1 }` 在改造后原样保留也能通过全部现有门禁——(4) 只看 `SubscriptionStatus.*` 字面量、G-UNIT 测的是 `credits.ts` 纯函数、G-COMPILE 只看类型。C-32 已把 `generateGptResponse` 列为复用义务调用点，故新检查项不扩大设计范围，只为既有义务补门禁。 | G-WIRING (b) 新增检查项 (8)【`src/ai-animation/operations.ts`、`src/demo-ai-app/operations.ts`】禁 `credits: { decrement:` 对象字面量、要求扣减实参引用 C-13 builder 出参，并显式把 `payment/credits.ts` 排除出扫描集合；(c) 增「以 (4) 通过充当扣减半边证据」；W-17 证据引用补该项的 demo 侧注入实证；矩阵 C-32 行门禁列改为「检查项 (4) 谓词侧 + (8) 扣减侧」。**部分采纳的边界**：review 另建议矩阵 C-13 行同步补该检查项，**未采纳**——C-13 在 round 6（R6-F09/S-02）被有意从 G-WIRING (a) 移出（其调用点义务已析出为 C-32），矩阵 C-13 行补 G-WIRING 会破坏「矩阵门禁列 ↔ 纪律 (a)」双向差集为空这一机检判据；改由 C-32 行承载，覆盖等价。 | 0 |
| R7-F07 | p2 | G-WIRING 检查项 (2) 第一分句「传入 `$transaction` 的数组元素必须来自 `animationPersistencePlan` 出参」与 Prisma 实际形态不自洽：元素是 `PrismaPromise`，纯函数出参是参数对象，逐字实现必恒红。 | G-WIRING (b)(2)；C-11、C-28 | 采纳 | 亲验成立：`demo-ai-app/operations.ts:59` 构造 `createResponse`、`:66` `const transactions: PrismaPromise<…>[] = [createResponse]`、`:78-85` 构造 `decrementCredit`、`:87` `push`、`:96` `prisma.$transaction(transactions)`。**对 review 建议修法的修正**：其拟稿只覆盖「`$transaction` 的实参数组元素」，对模板这种「局部变量 + `push`」范式仍不可判定；本裁决把判据显式扩为「数组字面量元素 + 变量初始化元素 + 对该变量的 `push(...)` 实参」。 | (2) 第一分句重写为上述三类事务数组元素判据 + 「这些调用的实参须为 `animationPersistencePlan(...)` 出参的属性访问」，并显式禁止「元素来自纯函数出参」这一表述；(c) 增「只施加到 `$transaction` 直接实参而不回溯变量初始化与 `push`」为无效证据。 | 0 |
| R7-F08 | p2 | 四条重量级门禁的 (d) 只有自然语言触发条件，把完成判定退回自我判断；且每轮必跑集合的代理对象全为文本/结构，本设计不存在任何每轮执行的**行为**门禁。 | 完成纪律 (d) 列：G-COMPILE / G-UNIT / G-CLIENT / G-WIRING | 采纳（两方案并取） | 主张成立：审计轮协议只复跑「每轮必跑」门禁 + 本轮新 closed 工作项的触发式门禁，故早轮以 G-UNIT 关闭的工作项，其覆盖模块在后续轮次被改动时的行为回归无任何机械捕获路径。成本理由亦成立：G-UNIT 与 G-CLIENT 的 (b) 是同一条命令，合并执行边际成本为零。 | G-UNIT / G-CLIENT (d) 改为**每轮必跑**（自 W-13 置 closed、其 (2) 登记 `wasp test client run` 可跑起算；W-13 仍 open 的轮次按 `git diff --name-only <BASELINE_SHA> -- template/app/src` 非空判定），二者即每轮必跑集合中仅有的**行为**代理门禁；G-COMPILE / G-WIRING / G-SYNC 的 (d) 各给出可执行触发命令与其关联路径集合，并在各自 (c) 增列「以『本轮没改相关代码』自行判定未触发」为无效证据；「权威源提醒」的每轮必跑集合由四条扩为六条；W-13 (1) 的注入实证义务同步扩为六条门禁各一次。 | 0 |
| R7-F09 | p3 | G-ENV (b)(1) 的 grep 输出含 `template/app/` 前缀，与 C-21 基线的路径形态不一致，「逐项一致」比对按字面执行必失败。 | G-ENV (b)(1)；C-21 | 采纳（并入 R7-F01 的 (b) 重写，不为 p3 单独扩写正文） | 主张成立（亲验：`grep -rE "process\.env" template/app/src` 输出行首为 `template/app/src/...`，而 C-21 基线以 `src/...` 形态枚举）。落点合并依据与 R5-F11、R6-F10 先例一致：G-ENV (b) 因 R7-F01（p1）本就整段重写，重写时把「先剥除 `template/app/` 前缀」写为判定的组成部分即可，不新增正文条款。 | G-ENV (b)(1) 内的归一化步骤（属完成纪律字段，非正文）。 | 0 |
| R7-F10 | p3 | §1 的 OpenAI 现状断言经复核属实，但未记录 `gpt-4o` 的 legacy/快照退役状态，R-04 的风险表述可加强。 | §1 OpenAI 能力段；C-05、C-08、D-03、R-04 | 采纳为 Backlog（正文不改） | 主张成立且 review 自陈不构成阻塞（基础别名 `gpt-4o` 无关停公告，C-05 取值当前可用）。按协议「禁止为 p3 扩写正文」，R-04 补句与 §1 复核日期标注均属正文扩写，故只登记 Backlog 供人工采纳。 | Backlog 新增 B-10（含复核日期 2026-07-27、快照关停事实与拟采纳的两处改法）。 | 0 |

### 对账（依据裁决记录）

- **复提核查**：逐条比对 design-round 1~6 的全部主张与锚点，本轮 **10 条全部非复提**，复提计数一律为 0。逐条依据：R7-F01 锚 G-ENV 的 git 基线——既往涉 G-ENV 的裁决（R6-F07）争的是 C-21 基线枚举内容，从未主张过 G-ENV 自身判据的 ref 缺失；R6-F05 虽是同类失效模式，但其锚点是 G-GUARD 且已裁决落地，本轮是**另一条门禁**的同类缺陷，属新锚点而非复提。R7-F02 锚 G-SYNC (b) 的趟次结构与 `.diff` 删除检测，既往仅 B-04/B-07 涉 G-SYNC 且争的是迁移历史与 template-test 判别力，主张不同。R7-F03/F07 锚 R6 轮**新写入**的 G-UNIT (b)(1) 预言机清单与 R6-F02 重写后的检查项 (2)，是对新文本的新主张。R7-F04/F05 锚 C-24/C-33 的枚举完整性，二者的枚举内容分别在 R5/R6 轮写入，遗漏项（`plans.ts`、`stats.ts:41`）此前从未被主张。R7-F06 的扣减半边覆盖缺口、R7-F08 的触发条件可判定性、R7-F09 的路径前缀归一化、R7-F10 的模型退役风险面，在既往六轮裁决中均无同锚点同主张记录。
- 本轮无复提计数达 2 者；**争议项小节保持为空**。
- **p2 → p3 降级规则核查**（规则：p2 锚定的条款在上一轮评审时已存在且**未**在上一轮裁决中修改 → 降级）。design-round 6 修改的条款为 C-06、C-07、C-08、C-09、C-11、C-13、C-21、C-24、C-25、C-28，新增 C-29~C-40。逐条核查 6 条 p2：
  - R7-F03 锚 G-UNIT (b)(1) —— 完成纪律字段，**非规范性条款**，规则按字面不适用（与 R3-F06/R4-F05/R5-F05/R6-F06 的既定先例一致）→ **不降级**；且其锚定文本正是 R6 轮重写产物。
  - R7-F04 锚 C-24 —— C-24 是上一轮（R6-F09）的修改落点，「上一轮未修改」前提不成立 → **不降级**。
  - R7-F05 锚 C-33 —— C-33 为上一轮**新增**条款，前提不成立 → **不降级**。
  - R7-F06 锚 G-WIRING (b)(4) —— 完成纪律字段，规则不适用；且 (4) 的当前文本由 R6-F09 拆出 C-32 后同轮改写 → **不降级**。
  - R7-F07 锚 G-WIRING (b)(2) —— 完成纪律字段，规则不适用；且该检查项正是 R6-F02 的修改落点 → **不降级**。
  - R7-F08 锚完成纪律 (d) 列 —— 完成纪律字段，规则不适用 → **不降级**。
  - 结论：本轮无 p2 被降级为 p3。
- **p3 处置与「禁止为 p3 扩写正文」的边界**：两条 p3 均未在正文（§1~§7）新增条款或说明句。R7-F09 并入 R7-F01 的 G-ENV (b) 重写（完成纪律字段，非正文），依据 R5-F11、R6-F10 两次先例；R7-F10 全部落在 Backlog B-10，正文 §1 与 R-04 一字未改。Backlog 本轮仅新增 B-10，无删改，符合「只进不出」。
- **severity 未被规避**：2 条 p1（R7-F01、R7-F02）全额按原 severity 采纳并落文档，无降级、无 disputed；6 条 p2 中 5 条全额采纳、1 条（R7-F06）部分采纳且已在裁决栏写明未采纳子项（矩阵 C-13 行）的确切边界与机检理由；本轮**无驳回项**。
- **对 review 建议修法的两处修正**（均为收紧、非规避）：R7-F07 把判据从「`$transaction` 实参数组元素」扩为含变量初始化元素与 `push(...)` 实参，否则对模板既有范式仍不可判定；R7-F06 把矩阵落点从 C-13 行改为 C-32 行，以保 round 6 建立的矩阵↔纪律双向机检判据不破。
- **未写入的收敛产物**：按 additional task 2 终止判定，本轮**未收敛**（存在已采纳且非争议的 p1），故「设计文档规范候选条目」不予写入 Backlog——该动作仅在收敛分支执行。

### 入口自检

修订后已执行入口自检（结构 + 语义），结论如下（不写回设计文档）：

- 结构：头部四小节 + 正文七小节齐备；进度账本七列字段完整；文档内无裁决/轮次叙事。
- ID 唯一性与可解析（机检脚本）：条款 C-01~C-40 各定义一次、无缺号无重号；工作项 W-01~W-18 各一次；门禁 9 条各一次；Backlog B-01~B-10；风险 R-01~R-04；验收 A-01~A-09；决策 D-01~D-07。C/W/G/A/R/B/D 七类前缀的「引用集 − 定义集」差集为空，**无悬空 ID**（D-xx 定义于决策记录表，非列表项）。
- 覆盖（机检）：追溯矩阵 40 行与条款集合双向一一对应；G-ENV/G-COMPILE/G-UNIT/G-CLIENT/G-WIRING/G-SYNC 六条门禁的「矩阵门禁列 ↔ 纪律 (a)」双向差集**均为空**（R7-F06 的落点选择即为保此判据）；实现/测试工作项映射为空者仍仅 C-20/C-21/C-22/C-23/C-34/C-40 六条，豁免理由沿用说明 1，本轮无新增空映射。
- 单一事实源：本轮新写文本均落在唯一权威处——事务数组元素判据仅在 G-WIRING (b)(2)、扣减内联禁令仅在 (8)、`plans.ts` 的确定性核心归属仅在 C-24、`stats.ts:41` 的不适用判定仅在 C-33（§1 仅陈述代码事实并以「不适用范围见 C-33」引用，不复述判定）、G-SYNC 两趟工作流仅在其 (b)（W-10 仅引用其序列）、每轮必跑集合仅在「权威源提醒」与各门禁 (d)。§7 经 S-01 修复后不再复述任何条款内容。
- 判定强度与代理对象：新检查项 (8) 归入 G-WIRING 既有的**文本/结构**代理声明，未被当作行为证据；G-UNIT/G-CLIENT 升为每轮必跑后，每轮必跑集合首次含**行为**代理门禁（R7-F08 修复验证标准的第二项），G-CLIENT 对 C-25 的文本/结构代理声明与 R-03 缺口保持不变。
- 修复验证标准复核（逐条机检）：F-01 固定 SHA 判据在位、F-02 「复跑/首趟非 0 不构成失败/删除检测/(c) 删除条目/W-10 两趟序列」四项齐备、F-03 无条件 CSP 预言机已消失且条件式在位、F-04 `plans.ts` 入列、F-05 `SubscriptionStatus` 全库 15 处归属对账无余项、F-06 检查项 (8) 扫描集合含 demo 文件且 W-17 覆盖其注入实证、F-07 旧表述已删除、F-08 (d) 列无自然语言触发条件残留（`grep -on "触发式（[^）]*）"` 无命中）、F-10 B-10 在位且正文未改。全部 PASS。
- **遗留缺口（如实记录，非本轮可闭合）**：本机仍无 Wasp CLI、无已安装依赖、无 `gpatch`/GNU diffutils，故本轮**仍未能**实跑任何门禁，亦未完成任何「注入—变红—还原」实证；义务归 W-13（本轮扩为六条每轮必跑门禁各一次，其中 G-GUARD 与 G-ENV 各需未提交/已提交双状态）与 W-17（G-WIRING 逐检查项，现含新检查项 (8) 的 demo 侧注入），风险登记于 R-02。G-SYNC 的两趟工作流为源码静态推演，未实跑，登记为下一轮复核点。

### 终止判定

- review 中存在 p1 finding（R7-F01、R7-F02），处置均为采纳（无一为 disputed）→ 按 additional task 2 终止判定第一分支：**未收敛**，以 `Please execute prompt/ai-html-animation.md Task 1 additional task 1.` 启动独立复审轮。下一轮须经独立复核的重点：(1) G-SYNC 两趟工作流为静态推演，其「首趟允许非 0 + 复跑四条判定」在真实 `gpatch` 环境下是否确实可收敛（尤其 `NavBar/constants.ts.diff` 的冲突消解是否会反过来污染 `template-test` 半边）；(2) G-UNIT/G-CLIENT 升为每轮必跑后，「自 W-13 closed 起算」这一条件触发在审计轮协议下是否真的可机械判定（谁读账本、W-13 若 reopened 如何回退）；(3) 新检查项 (8) 的「扣减实参必须引用 builder 出参」在 `demo-ai-app` 侧是否可由同一份 AST 脚本与 (2) 共用判据实现，抑或两处形态差异会迫使放宽；(4) C-24 补入 `payment/plans.ts` 后，C-38「无密钥可验证」对该文件既有三个纯函数是否隐含要求补测试（是否形成未登记的工作项缺口）；(5) R7-F06 未采纳「矩阵 C-13 行同步」这一部分驳回，是否使 C-13 的扣减半边在矩阵视角仍不可见；(6) G-COMPILE/G-WIRING 新写入的触发路径集合是否与各自 (a)/检查项方括号集合完全对齐（有无遗漏 `template/app/schema.prisma` 之外的影响面）。

---

## design-round 8

评审对象：`docs/ai-html-animation.md`（`round: 0/20`，条款 C-01~C-40、工作项 W-01~W-18）；评审输入：`docs/ai-html-animation-review.md`（S-01、S-02 + F-01~F-09，p0=0 / p1=1 / p2=3 / p3=5）。

本轮修改的落点 ID 汇总：**新增** C-41、D-08、W-19、B-11、B-12、B-13、B-14；**修改** W-10、W-12、W-13 (1)(2)(4)、R-02、G-LINT (a)(c)、G-PRETTIER (a)(c)、G-COMPILE (b)(c)、G-GUARD (b)、G-SYNC (b)(3)、G-WIRING (b)(3)、§1（门禁环境现状断言改写 + 新增三条现状断言）、§6 矩阵（新增 C-41 行、说明 1 枚举）、A-09；**新增结构** 完成纪律表下方「门禁命令原文」代码块。

### 结构违规处置（无条件修复）

| ID | 处置 | 落点 |
|----|------|------|
| S-01 | 已修复 | W-13 证据引用 (1) 中「G-GUARD 与 G-ENV 须在注入未提交/已提交两态各做一次，两次均须变红——二者判据均以固定基线 ref 比对差异，未提交态单次实证不足以证明判别力」整句删除，改为纯引用形态「**G-GUARD 与 G-ENV** 的实证按其各自 (c) 所界定的两态各做一次」。该判据的完整陈述此后唯一存在于 G-ENV (c) 与 G-GUARD (c)（此二处互为同一判据在各自门禁上的实例化，非同一位置的重复）。 |
| S-02 | 已修复 | R-02 由「枚举工具链缺失情形 + 复述『未就绪记为不可执行、禁止默认通过』规则」压缩为「『环境前置』段所列工具链尚未就绪（现状见 §1），受阻门禁为 G-COMPILE、G-UNIT（主路径）、G-CLIENT、G-SYNC；搭建与实证归 W-13」——仅剩 ID 引用与受阻门禁列表，工具链枚举与通则的唯一权威处回到完成纪律「环境前置」段。 |

### 逐条裁决（按 severity 高→低）

| ID | severity | 主张摘要 | 位置锚点 | 裁决 | 证据 / 理由 | 修改落点 | 复提计数 |
|----|----------|----------|----------|------|-------------|----------|----------|
| R8-F01 | p1 | G-PRETTIER 在 `round: 0` 基线即为红（7 个文件），该现状未被 §1 记录；按原文实施，收尾门禁规则将使 W-10/W-12 恒不可关闭。 | G-PRETTIER 行；§1；W-10、W-12、C-22 | 采纳（取 review 的路径 (b)） | 亲验成立：仓库根 `npm run prettier:check` → 退出码 1，判红 `AGENTS.md`、`docs/` 三份、`prompt/ai-html-animation.md`、`prompt/skill/_launch_common.sh`、`skill/testing/test-design-methodology.md`；对照 `npm run lint` → 退出码 0。成因为配置事实（`prettier:check` 扫描根 `.`，`.prettierignore` 与根 `.gitignore` 均未覆盖上述路径），与本方案任何变更无因果关系。**路径 (a) 经核不可行**：7 个红文件中 `prompt/ai-html-animation.md`（任务规范）、`AGENTS.md`、`skill/testing/test-design-methodology.md`、`prompt/skill/_launch_common.sh` 明确在本方案改动范围外，`docs/` 三份由设计/评审/裁决轮每轮重写、须每轮追加格式化才不复红；故取 (b)。(b) 与仓库既有先例同类：`.prettierignore` 已以「格式化 `.md`/`.mdx` 可能引入逻辑变更」为由排除 `**/blog/**/*.md(x)`。 | §1 新增「风格门禁基线现状」断言（含两条命令与退出码、7 个文件清单、成因配置事实）并改写原「门禁环境现状」断言（仓库根已装依赖，故 G-LINT/G-PRETTIER 已可执行，其余门禁仍不可执行）；§3 新增 D-08（唯一结论 + 两条被否路径否因）；§4 新增 C-41（判定面 = 交付面，排除项为封闭枚举，落地方式穷举为 `.prettierignore` 与 `eslint.config.js` 两处）；账本新增 W-19（执行 C-41，证据含正反两次判别力实证）；G-PRETTIER (a) 增引 C-41、(c) 显式限定「目标文件」为交付面内文件并声明按 C-41 的排除不构成绕过、枚举外的排除构成绕过；W-10/W-12 证据引用挂接 W-19 前置；矩阵新增 C-41 行、说明 1 枚举补 C-41、A-09 补 C-41。 | 0 |
| R8-F02 | p2 | G-LINT/G-PRETTIER 的仓库根全域扫描会覆盖 G-SYNC 同轮就地物化的 `opensaas-sh/app/`，在冲突消解窗口内产生与 C-22/C-23 无关的假红，无任何清理或顺序约束。 | G-LINT、G-PRETTIER、G-SYNC 行；W-10 | 采纳（取 review 建议的 (b)，并**扩到 template-test 半边**） | 亲验成立且范围比 review 所测更大：review 只探针验证了 `opensaas-sh/app` × prettier；本轮在 `opensaas-sh/app/src/` 与 `template-test/app/src/` **各**放探针，`npm run prettier:check` 与 `npx eslint` **四种组合全部报错**（探针已删除、两目录已复原）。成因为配置事实：Prettier 3 只读根 `.gitignore` 与 `.prettierignore`，ESLint 只读 `eslint.config.js:9-17` 的 `ignores`，二者均未含这两棵生成树；且 `template-test/tools/patch.sh` 的 `trap` 只清理其临时 base 目录，`template-test/app` 与 `opensaas-sh/app` 同样留存于磁盘。取 (b) 而非 (a)（G-SYNC 增清理步骤）的理由：(b) 不依赖门禁执行顺序，且与 `project-principles.md` §代码职责 5「生成出的 app 目录不提交」一致。 | 与 R8-F01 合并落点：C-41 的排除枚举第 (2) 类即 `opensaas-sh/app/`、`template-test/app/`，`eslint.config.js` 的 `ignores` 增列二者的 `/**`；G-LINT (c) 与 G-PRETTIER (c) 各增「以派生应用生成树内的命中判本门禁不通过」为无效证据；§1 新增「派生生成树与风格门禁的交叠」现状断言（含 `trap` 对照与四种组合实证）；W-19 的判别力实证覆盖两棵树的反例与 `template/app` 的正例。 | 0 |
| R8-F03 | p2 | G-COMPILE (b) 禁止 `tsc -b` 的理由「`tsconfig.wasp.json` 未设 `composite`，`tsc -b` 必以 TS6306 非 0 退出」为事实错误，(c) 的「必然失败的」定语同源。 | G-COMPILE (b)(c) | 采纳 | 亲验成立：`npx tsc -b template/app/tsconfig.json`（tsc 5.9.3）输出中 **TS6306 出现 0 次**，错误集合全部源于 `wasp/*`/`@types/*` 不可解析。**本轮补充的独立证据**（review 未测）：该命令确实在工作树落盘 `template/app/.wasp/out/user/**` 与 `template/app/tsconfig.wasp.tsbuildinfo`（因 `tsconfig.src.json` 设 `composite: true`、`outDir: ".wasp/out/user"`），即 review 建议的替代理由「与门禁不改工作树冲突」经实证成立，而非仅推测。该产物系上一评审轮实验残留，本轮已清理。注：被证伪的正是 design-round 5 采纳 R5-F05 时写入的理由；本轮据实推翻，结论（禁用 `tsc -b` 作为本体）不变，理由更换。 | G-COMPILE (b) 的禁用理由整句替换为落盘副作用（附配置锚点与「非 0 退出成因与 C-19/C-27 无关」的实证结论，引用 §1）；(c) 删去「必然失败的」定语并改为「其失败成因与 C-19/C-27 无关，见 (b) 与 §1」；§1 新增「编译门禁最小实验」现状断言（tsc 版本、TS6306 计数 0、落盘路径与清理、三个 tsconfig 的配置锚点）；W-13 (2) 增列「依赖就绪后 `npx tsc -b` 的退出码与 `grep -c TS6306` 结果，跑后须清理落盘产物」以满足本条修复验证标准的可复跑要求。 | 0 |
| R8-F04 | p2 | G-WIRING 检查项 (3) 的理由「本方案不改动 `demo-ai-app/operations.ts`」与同门禁检查项 (4)(8)、C-32、W-06 自相矛盾。 | G-WIRING (b)(3)；(4)(8)、C-32、W-06 | 采纳 | 亲验成立：检查项 (4)(8) 的方括号扫描集合均含该文件，(8) 更明言其注入实证须在该文件侧做；C-32 点名 `generateGptResponse` 须复用 canonical 实现；代码事实 `demo-ai-app/operations.ts:102-105` 现存字面比较、`:76-85` 现存内联 `credits: { decrement: 1 }`，二者按 C-32/C-13 必被改写。子句中「无对应派生 diff」一节属实（`opensaas-sh/app_diff` 下无 `src/demo-ai-app/operations.ts.diff`），错误仅在「本方案不改动之」这一无限定断言。 | G-WIRING (b)(3) 的理由改为作用域限定表述：「其 OpenAI 客户端构造在模块顶层，不在 C-04 所约束的 action 内，本方案**不触碰该构造**；本方案对该文件的改动仅限 credits 半边（见 C-32、W-06 与检查项 (4)(8)），且该文件无对应派生 diff，故不进入 C-22 的受影响产物枚举」。 | 0 |
| R8-F05 | p3 | G-GUARD (b)(2)(3) 与 G-SYNC (b) 复跑判定 (3) 的命令含 markdown 表格转义 `\|`，逐字复制到 shell 后判据恒不命中，门禁恒绿。 | G-GUARD (b)；G-SYNC (b)(3) | 采纳（落点在完成纪律字段，非正文；边界见下方「p3 边界」） | 亲验成立且**范围比 review 所述更大**：review 只指出 (2)(3) 的**正则**分支恒不命中；本轮核对发现 G-GUARD (b)(1)(2) 中的 `\|` 是**shell 管道**本身，逐字复制后 `git diff` 会因未知参数报错、经 `! ( … )` 翻转反而**退 0**，即恒绿而非报错，失效更隐蔽。本循环执行者以文档源码为输入，故风险为实。 | 含管道的四条命令从表格单元格移入完成纪律表下方新增的「门禁命令原文」fenced code block（唯一权威文本，表内改为编号引用 + 语义描述）；G-GUARD (b) 与 G-SYNC (b)(3) 相应改写。**修复验证标准已在本轮实跑满足**：从文档源码逐字提取四条命令（`<BASELINE_SHA>` 代入 `22c2013`），干净工作树上四条**均退 0**；注入违规后——`template/app/src/env.ts` 追加 `// eslint-disable-next-line`、新建含 `it.skip(` 的 `*.test.ts`、`opensaas-sh/app_diff` 写入含 `<<<<<<<` 的探针——对应三条**均退 1**；(2) 的删除检测因仓库现无 `*.test.ts` 被跟踪，以 `printf 'src/a.test.tsx' \| grep -qE …` 验证其正则分支命中（退 0），其管道与 diff 分支与 (1) 同构且已实证。全部注入已还原，`git status` 复原。 | 0 |
| R8-F06 | p3 | C-03 的「`1000`（字符）」与 zod `.max()` 的 UTF-16 code unit 计数口径不一致，G-UNIT (b)(4) 的边界用例设计无法暴露该差异。 | C-03；C-02、C-18、G-UNIT (b)(4)、§5 | 采纳为 Backlog（正文不改） | 主张成立（zod 字符串 `.max()` 以 `String.prototype.length` 计数，非 BMP 字符每字符 2 个 code unit），且 review 自陈前后端口径一致、不产生行为分叉，属措辞精度问题。修法须改 C-03 正文 + §5 术语表 + G-UNIT (b)(4) 用例清单，按协议「禁止为 p3 扩写正文」不予落地。 | Backlog 新增 B-11（含拟改措辞与拟增用例）。 | 0 |
| R8-F07 | p3 | `tools/check-wiring.mjs` 落在仓库根与「仓库根只放跨项目工程配置」存在张力，§3 未登记该放置取舍。 | G-WIRING (b)；W-17；§3 | 采纳为 Backlog（正文不改） | 主张成立：`tools/` 现有内容（`dope.sh`、`README.md`、`wasp`）全部是跨项目工具链，而该脚本 8 个检查项全部锚定 `template/app` 内具体文件，§3 D-01~D-07 无对应条目。但两条路径都可行、不阻塞；修法（新增决策记录条目）本身即正文扩写，按协议不予落地。 | Backlog 新增 B-12（含倾向性结论「保留现址」及其理由，与改址路径须同步的三处）。 | 0 |
| R8-F08 | p3 | C-25 的 CSP 指令集会静默阻断 `data:` 字体/音视频、`blob:`、`eval`/`new Function` 四类**不产生外部请求**的自包含写法，该限制未登记。 | C-25；C-06、R-03 | 采纳为 Backlog（正文不改） | 主张成立：`default-src 'none'` 覆盖未显式列出的 fetch 指令，`font-src`/`media-src` 未列、`img-src` 未含 `blob:`、`script-src` 未含 `'unsafe-eval'`，四类均属 C-06 意义上的自包含形态；R-03 已登记的两个残余面不含本类。不影响正确性与安全基线，属可用性边界的显式化；修法须改 C-25 与 C-06 正文，按协议不予落地。 | Backlog 新增 B-13（含四类枚举、倾向取「收紧措辞 + 提示词侧对齐」而非放宽策略串的理由）。 | 0 |
| R8-F09 | p3 | W-13 的环境核验清单未覆盖 G-CLIENT 所依赖的 DOM 断言匹配器可用性；若需新增 devDependency，改动会触碰 C-22 未枚举的 `package.json.diff`。 | W-13 (3)(4)；G-CLIENT、W-09、C-22 | **部分采纳**：账本半边采纳（落点在证据引用，非正文），C-22 半边采纳为 Backlog | 亲验成立：`template/app/package.json` 的 devDependencies 为 `@faker-js/faker`、`@tailwindcss/vite`、`@types/{express,node,react}`、`@wasp.sh/spec`、`prisma`、`typescript`、`vitest`、`vite`，**无** `@testing-library/*` 与 `jsdom`；`opensaas-sh/app_diff/package.json.diff`、`package-lock.json.diff` 与 `template-test/app_diff/package.json.diff` **均存在**。W-13 半边属该工作项自身职责（「建立并实证门禁运行环境」）的自然补全，落点在账本证据引用字段而非正文；C-22 枚举的增补是正文改动，按协议 p3 不落地。 | W-13 (4) 增列「在 `template/app` 内实跑最小 `*.test.tsx` 并做一次 DOM 断言，记录匹配器来源与退出码；若需新增 devDependency 则按 additional task 3 登记为计划外必要工作项（派生同步面见 B-14）」；Backlog 新增 B-14（C-22 枚举补 `package.json.diff`/`package-lock.json.diff` 的拟改法）。 | 0 |

### 对账（依据裁决记录）

- **复提核查**：逐条比对 design-round 1~7 的全部主张与锚点，本轮 **9 条全部非复提**，复提计数一律为 0。逐条依据：
  - R8-F01/R8-F02 锚 G-LINT/G-PRETTIER 的**判定面**。既往唯一涉 G-PRETTIER 的裁决是 R3-F07，争的是其 (a) 引用条款错误（C-23 → C-22），从未主张过判定面/基线红色；主张与锚点字段均不同。
  - R8-F03 与 R5-F05 锚点同为 G-COMPILE (b)，但**方向相反**：R5-F05 主张「`tsc -b` 因缺 `composite` 必失败」并被采纳写入，R8-F03 主张该已写入的理由为事实错误并附实跑证据推翻之。对既有裁决产物的证伪不属「同一主张的复提」，且附有新证据（TS6306 计数 0、落盘副作用实证）。
  - R8-F04 锚 G-WIRING (b)(3)，该检查项文本自 R5-F02 新建 G-WIRING 后未被任何裁决改写过，其与 (4)(8) 的矛盾在 R7-F06 新增检查项 (8) 后才完全成立，属新主张。
  - R8-F05 锚 G-GUARD (b) 与 G-SYNC (b) 的命令**转义形态**。既往涉此二门禁的裁决（R6-F05 争基线 ref、R7-F02 争趟次结构）均无一涉及命令文本的可复制性，「转义」二字在前七轮裁决记录中零命中。
  - R8-F06（C-03 计数口径）、R8-F07（脚本落点与代码职责 7）、R8-F08（CSP 指令集的连带阻断面）、R8-F09（DOM 匹配器核验）在既往七轮中均无同锚点同主张记录。
- 本轮无复提计数达 2 者；**争议项小节保持为空**。
- **p2 → p3 降级规则核查**（规则：p2 锚定的条款在上一轮评审时已存在且**未**在上一轮裁决中修改 → 降级）。design-round 7 的修改落点为 C-24、C-33 及六条门禁的纪律字段。逐条核查 3 条 p2：
  - R8-F02 锚 G-LINT/G-PRETTIER 行 —— **完成纪律字段，非规范性条款**，规则按字面不适用（沿用 R3-F06/R4-F05/R5-F05/R6-F06/R7-F03 等既定先例）→ **不降级**。
  - R8-F03 锚 G-COMPILE (b)(c) —— 完成纪律字段，规则不适用；且 (c)/(d) 正是上一轮 R7-F08 的修改落点，即便按类比也不满足「上一轮未修改」前提 → **不降级**。
  - R8-F04 锚 G-WIRING (b)(3) —— 完成纪律字段，规则不适用；且其矛盾对象 (8) 为上一轮 R7-F06 新增 → **不降级**。
  - 结论：本轮无 p2 被降级为 p3。
- **p3 处置与「禁止为 p3 扩写正文」的边界**（如实记录，供下一轮复核）：5 条 p3 中 3 条（R8-F06/F07/F08）全额落 Backlog，正文一字未改；2 条落在**头部小节字段**而非正文——R8-F05 改 G-GUARD/G-SYNC 的 (b)（完成纪律字段）并新增表下命令代码块，R8-F09 改 W-13 的证据引用（进度账本字段）。二者均援引 R5-F11、R6-F10、R7-F09 的既定先例（p3 可并入头部小节落点，不计为正文扩写）。与既往先例的**差异**：前三次均是并入同轮某条 p1/p2 的重写落点，本轮这两条无同锚点的高 severity 裁决可并。选择落地而非仅登记 Backlog 的理由：R8-F05 若延后，四条门禁命令在整个实现循环中判别力为零且**静默**恒绿（其中 (1)(2) 的失效表现为命令报错后被 `!` 翻转为通过，W-13 的实证也未必能识别成因），与「只紧不松」的变更协议冲突；R8-F09 是 W-13 自身职责范围内的核验项补全，不引入新约束。两处均为纯收紧、未新增任何条款。
- **severity 未被规避**：唯一 p1（R8-F01）全额按 p1 采纳并落文档，无降级、无 disputed；3 条 p2 全额采纳；R8-F09 为部分采纳且已在裁决栏写明两半边的确切落点与理由。本轮**无驳回项**，故无需附驳回证据。
- **对 review 建议修法的两处扩大**（均为收紧、非规避）：R8-F02 把排除面从 review 实证过的 `opensaas-sh/app/` 扩到 `template-test/app/`（本轮补测 eslint × 两目录共四种组合均命中）；R8-F05 把修法从「(2)(3) 的正则」扩到含 (1) 在内的四条命令（管道本身亦被转义）。
- **未写入的收敛产物**：按 additional task 2 终止判定，本轮**未收敛**（存在已采纳且非争议的 p1），故「设计文档规范候选条目」不予写入 Backlog——该动作仅在收敛分支执行。
- **本轮对工作树的两处非文档操作**（如实记录）：(1) 删除上一评审轮 `tsc -b` 实验残留的 `template/app/.wasp/`（其 `out/user/**` 编译产物）与 `template/app/tsconfig.wasp.tsbuildinfo`——二者未被跟踪，留存会进入 `dope.sh` 的 diff 面并污染 G-SYNC；(2) R8-F05 的判别力实证注入与还原（见其裁决栏），实证后 `git status --porcelain` 与本轮开始时一致。**未**执行 C-41/W-19 所述的 `.prettierignore` 与 `eslint.config.js` 改动——那是实现循环的工作，见下方入口自检。

### 入口自检

修订后已执行入口自检（结构 + 语义），结论如下（不写回设计文档）：

- 结构：头部四小节 + 正文七小节齐备；进度账本七列字段完整；文档内无裁决/轮次叙事（新增的 D-08、C-41、W-19、B-11~B-14 均以设计语言陈述，未出现 finding/轮次编号）。
- ID 唯一性与可解析（机检脚本）：条款 C-01~C-41 各定义一次、无缺号无重号；工作项 W-01~W-19 各一次；门禁 9 条各一次；Backlog B-01~B-14；风险 R-01~R-04；验收 A-01~A-09；决策 D-01~D-08。C/W/G/A/R/B/D 七类前缀的「引用集 − 定义集」差集**均为空**，无悬空 ID。
- 覆盖（机检）：追溯矩阵 41 行与条款集合**双向一一对应**（新增 C-41 行）；实现/测试工作项映射为空者为 C-20/C-21/C-22/C-23/C-34/C-40/C-41 七条，新增的 C-41 已并入说明 1 的豁免枚举（门禁判定面约束，不产生运行时行为分支，由 G-LINT/G-PRETTIER 自身机检）。
- 门禁命令可复跑性（机检 + 实跑）：全文表格单元格内**不再有** `\|`；唯一残余的 `\|` 在 C-33 正文的 `grep -rn "SubscriptionStatus\.\(Active\|CancelAtPeriodEnd\)"` 中，该处是列表项而非表格单元格，`\|` 为 GNU BRE 的交替语法本身、逐字复制正确，无需改动。「门禁命令原文」代码块的四条命令已按 R8-F05 裁决栏所述完成正反两向实跑。
- 单一事实源：本轮新写文本均落在唯一权威处——判定面约束仅在 C-41（G-LINT/G-PRETTIER 的 (a)(c) 与 W-19 仅引用其 ID，D-08 只记决策与否因、不复述排除枚举）；含管道的门禁命令仅在「门禁命令原文」代码块（表内仅编号引用）；`tsc -b` 的禁用理由仅在 G-COMPILE (b)（§1 只陈述实验事实，不作规定）；风格门禁基线红色的事实仅在 §1（W-10/W-12/R-02 仅引用）。S-01/S-02 修复后，W-13 (1) 与 R-02 不再是任何判据的第二权威出处。
- 判定强度与代理对象：C-41 只改判定面、不改判定强度，且其排除枚举为封闭枚举 + 在 G-LINT/G-PRETTIER (c) 双向界定（按枚举排除 ≠ 绕过，枚举外排除 = C-23 绕过），故不构成「只紧不松」变更协议意义上的放宽；G-LINT/G-PRETTIER 的代理对象仍为文本/结构，未被当作行为证据；每轮必跑集合仍为六条，未变。
- 修复验证标准复核（逐条）：F-01 —— §1 含实跑记录（命令 + 退出码 + 文件清单）✅、G-PRETTIER (b)(c) 与所选路径不再冲突 ✅、账本存在承载工作项 W-19 ✅；**「实跑 `prettier:check` 退出码为 0」这一项本轮不满足且属预期**：该项要求实际修改 `.prettierignore`，属实现循环的执行动作，设计循环只产出文档；本裁决把它转化为 W-19 的关闭证据（其证据引用第一句即「G-PRETTIER 与 G-LINT 各自实跑退出码 0」），并在 W-10/W-12 挂接 W-19 前置以免二者被基线红色阻塞——该边界列为下一轮复核点 (1)。F-02 —— 同理，探针一致性实证写入 W-19 的正反判别力要求 ✅。F-03 —— (b)(c) 中 TS6306 断言与「必然失败」定语均已消失 ✅、禁用理由附可复跑命令与 W-13 (2) 的实跑要求 ✅。F-04 —— 无限定的「本方案不改动之」已消失，文档内对该文件是否被改动的表述（(3)(4)(8)、C-32、W-06）一致 ✅。F-05 —— 源码逐字复制的正反实跑已完成 ✅。F-06/F-07/F-08 —— 按 p3 落 Backlog，其修复验证标准留待人工采纳时执行。F-09 —— W-13 (4) 含该核验项 ✅，C-22 半边留 B-14。
- **遗留缺口（如实记录，非本轮可闭合）**：本机仍无 Wasp CLI、无 `template/app` 依赖、无 `gpatch`/GNU diffutils，故 G-COMPILE、G-UNIT、G-CLIENT、G-SYNC 本轮仍不可实跑，「注入—变红—还原」实证仅在 G-GUARD/G-SYNC 的**命令层**（R8-F05）与风格门禁的**扫描面层**（R8-F02 探针）完成，门禁本体的判别力实证义务仍归 W-13 与 W-17，风险登记于 R-02。

### 终止判定

- review 中存在 p1 finding（R8-F01），处置为采纳（非 disputed）→ 按 additional task 2 终止判定第一分支：**未收敛**，以 `Please execute prompt/ai-html-animation.md Task 1 additional task 1.` 启动独立复审轮。下一轮须经独立复核的重点：
  1. **F-01/F-02 的修复验证标准被转化为 W-19 关闭证据这一处置是否可接受**——设计循环不改仓库配置、只出文档，故「本轮实跑 `prettier:check` 退 0」无法在裁决轮满足；若复审轮认为该转化不成立，应作为新 finding 提出并给出可在设计循环内完成的替代路径。
  2. C-41 把 `docs/`、`prompt/`、`skill/`、`AGENTS.md` 移出 prettier 判定面，是否与 C-22「提交前必须通过仓库根 `npm run lint` 与 `npm run prettier:check`」的原意冲突（本裁决的立场：C-22 约束的是交付面的格式，过程文档不属交付面；但该立场只写在 C-41 与 D-08，C-22 正文未动）。
  3. W-19 的正例实证（在 `template/app/src/` 放探针须变红）是否足以防止排除面被实现轮悄悄扩大；C-41 的「封闭枚举 + 枚举外排除即 C-23 绕过」是否可机械判定（无脚本核对 `.prettierignore` 实际内容与 C-41 枚举是否相等）。
  4. R8-F05 与 R8-F09 两条 p3 落在头部小节字段而非 Backlog，是否越过「禁止为 p3 扩写正文」的边界（本轮已给出理由与先例，请独立复核）。
  5. 新增的「门禁命令原文」代码块位于完成纪律表**下方**，与「约束的唯一权威定义在正文规范性条款」的头部声明是否协调（其性质为纪律条目 (b) 字段的外置文本，非新条款）。
  6. G-COMPILE (b) 换用的禁用理由「落盘副作用与门禁不改工作树冲突」——「门禁不得改动工作树」这一要求本身在文档中并无条款出处，是否构成新的悬空依据（若需要，应作为条款登记而非只在纪律字段陈述）。
