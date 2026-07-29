# open-saas-interview —— 基于 wasp-lang/open-saas 的 Floatboat 面试用 SaaS 模板仓库（Wasp 全栈模板 + 派生站点 diff 工具链）

# 项目原则：open-saas-interview

open-saas-interview 是基于 wasp-lang/open-saas 的 Floatboat 面试用 SaaS 模板仓库：提供一个开箱即用的 Wasp 全栈 SaaS 样板（认证、支付、文件上传、管理后台、AI demo），以及维护派生站点（opensaas.sh、template-test）的 diff/patch 工具链。

## 功能目标

1. 提供可直接 `wasp new -t saas` 复制启动的 SaaS 模板（`template/`），包含：邮箱验证 + 社交登录的全栈认证、订阅/一次性支付（Stripe / Polar / Lemon Squeezy 三选一）、AWS S3 文件上传、管理后台与访问统计（Plausible / Google Analytics）、OpenAI function-calling 示例应用、落地页。
2. 提供配套的博客/文档站模板（`template/blog`，Astro Starlight）与端到端测试套件（`template/e2e-tests`，Playwright）。
3. 维护两个派生应用：opensaas.sh 演示站（`opensaas-sh/`）与模板冒烟测试项目（`template-test/`）。派生应用不整体入库，只以 `app_diff/` 目录中的 diff 入库，通过 `tools/dope.sh` 在模板上 diff/patch 再生。
4. 作为面试环境，仓库保持干净、公开、可独立运行；面试任务与评分材料不进入本仓库。

## 技术目标

1. 模板对新用户「开箱即绿」：克隆后按 README 步骤即可通过 `wasp` 启动、通过 Playwright e2e、通过 CI 的 `npm run lint` 与 `npm run prettier:check`（Prettier 3 + organize-imports/tailwindcss 插件，ESLint 9 flat config + typescript-eslint + react-hooks）。
2. 全栈类型安全依赖 Wasp 的端到端类型推导：后端 operations 的类型必须能被前端自动推断，不引入第三方类型桥接层。
3. 第三方服务（支付、邮件、分析、存储、LLM）一律可替换：新增集成必须落在既有的 provider 抽象后面（如 `src/payment/paymentProcessor.ts` 之于 stripe/polar/lemonSqueezy），业务代码不得直接依赖某一家 SDK。
4. 对模板的任何修改必须保持派生项目可再生：改动 `template/app` 后，`opensaas-sh/app_diff/` 与 `template-test/app_diff/` 中受影响的 diff 必须同步更新，`dope.sh patch` 在两个派生目录上均能干净应用。
5. 环境变量集中在各模块 `env.ts` 用 schema 校验后使用，代码中不得裸读 `process.env`。

### 代码职责

1. `template/app/main.wasp.ts` 与各 feature 目录下的 `*.wasp.ts`（如 `payment/payment.wasp.ts`、`server/emailSender.wasp.ts`）：声明路由、页面、operations、jobs 等 Wasp 配置。新增页面/operation 必须在此声明，禁止绕过 Wasp 手工布线。
2. `template/app/schema.prisma`：唯一的数据模型来源；实体变更只改这里，不在代码中另建模型定义。
3. `template/app/src/` 按 feature 垂直切分（`auth/`、`payment/`、`file-upload/`、`admin/`、`analytics/`、`demo-ai-app/`、`landing-page/`、`user/`）：每个 feature 的页面、operations、server 逻辑都放在自己目录内；跨 feature 复用的纯工具放 `src/shared/`，仅前端的通用组件/hooks 放 `src/client/`，仅后端的通用逻辑（校验、脚本、邮件）放 `src/server/`。禁止 feature 之间互相 import 内部实现，只能经由 shared/client/server 层复用。
4. `src/payment/` 内：`paymentProcessor.ts` 定义处理器接口并做唯一切换点，`stripe/`、`polar/`、`lemonSqueezy/` 各自实现该接口；webhook 入口统一在 `webhook.ts`。任何支付逻辑改动不得让某个 provider 的类型或 SDK 泄漏到接口之外。
5. `opensaas-sh/` 与 `template-test/`：只存放 `app_diff/`、自身 blog/工具与 README；生成出的 app 目录不提交。对派生站点的定制一律表达为 diff，不 fork 代码。
6. `tools/dope.sh`：diff/patch 的唯一实现；派生项目的再生流程只能走它，不得手工复制文件。
7. 仓库根只放跨项目工程配置（eslint、prettier、CI、贡献文档）；不在根目录添加应用代码。

### 写代码的原则

1. 修根因不做绕过：Wasp 类型报错、Prisma 迁移冲突、e2e 失败，一律修声明/模型/实现本身，禁止用 `any`、`@ts-ignore`、跳过测试或 lint 例外来掩盖。
2. 模板阶段不做向后兼容：schema 或 operation 签名变更直接改到位并更新所有调用点，不保留旧字段、旧路由或兼容分支；不写数据迁移兼容层。
3. 逻辑不分叉：同一能力只有一条实现路径。多 provider 场景（支付、邮件、分析）差异只允许存在于 provider 实现层，选择只发生在配置/环境变量层，业务代码中不得出现 `if (provider === ...)` 分支。
4. 遵循 Wasp 惯例而非绕开框架：认证、路由、jobs、email 一律用 Wasp 声明式能力实现；确有框架不支持的需求时，先查 Open SaaS 文档（docs.opensaas.sh/llms.txt）与 Wasp 文档（wasp.sh/llms.txt）确认，再在方案中显式说明为何出框架。
5. 提交前必须通过 `npm run lint` 与 `npm run prettier:check`；改了 `template/app` 就必须验证受影响的 `app_diff` 仍可 patch。
6. 秘钥与环境相关值只进 `.env.*`（不入库）和 `env.ts` schema，代码与文档中不得出现真实密钥。

### 制定方案的原则

1. 方案文档必须完整满足下方「设计文档规范」，交付前通过其「入口自检」。
2. 涉及 Wasp / Open SaaS 框架能力的取舍，先联网核对两者的 llms.txt 文档再定方案，不凭记忆断言框架行为。
3. 不确定的行为（Wasp 编译产物、provider webhook 语义、dope.sh patch 结果）优先用最小实验验证，实验结论写入方案。
4. 这是公开模板与面试环境，方案不引入面试专有逻辑、私有服务依赖或需要付费凭据才能验证的路径；本地可用 mock/测试模式验证的方案优先。
5. 模板处于开发阶段：不做兼容与数据迁移设计，不为假设的未来需求预留抽象；但触碰 `template/app` 的方案必须包含派生项目 diff 的同步与验证步骤。
6. 安全按「公开 SaaS 模板」基线处理：认证、支付 webhook 校验、S3 签名 URL 等既有安全机制不得削弱；不做超出模板定位的安全审计流程。

**任何过程文档都默认产出到 prompt/output 下**

### 设计文档规范
方案文档同时服务两个收敛循环：设计循环（additional task 1 评审轮 / additional task 2 裁决轮）与实现循环（additional task 3 实现轮 / additional task 4 审计轮）。文档头部四个固定小节是实现循环的唯一共享状态载体，全部采用覆盖式维护，头部不得出现四小节之外的进度叙述。

**一、头部固定小节（依次四个）**
1. **进度账本**：第一行记录轮次计数 `round: k/N`（N 为实现循环轮次预算，初始化为 20）。其余内容为工作项列表，初始化时将实施范围分解为状态为 `open` 的工作项。每个工作项字段：稳定 ID（`W-01` 起，分配后不得重编号或复用）、状态（`open` / `closed` / `reopened` / `disputed`）、声明（不超过两句，细节通过规范性条款 ID 引用）、证据引用（门禁命令 + 用例文件或合同标识）、开启/关闭轮次、复开计数。状态迁移约束：置为 `closed` 必须同时挂接满足完成纪律的可复跑证据引用；`closed` 置回 `reopened` 必须附复跑失败记录；复开计数达到 2 的工作项一律置为 `disputed`。工作项只允许状态迁移，不允许删除。
2. **完成纪律**：实现循环的收敛判据（门禁集合）。每条条目必须包含四个字段：(a) 适用的声明或变更类型，引用规范性条款 ID 或注明规范出处；(b) 可复跑的门禁命令或可机检产物；(c) 无效证据界定——以失效类别表述（例如：测试环境无法暴露目标缺陷、断言未覆盖过程不变量、绕过生产代码路径），示例仅可基于已实证的缺陷新增，禁止投机性枚举；(d) 执行策略，取值为 `每轮必跑`（快速门禁）或 `按关联声明触发`（重量级门禁，下称触发式门禁）。无法给出可复跑判定方式的表述不得作为纪律条目。凡以确定性替代充当门禁的条目，必须声明其代理对象是「行为」还是「文本/结构」；文本存在性证据不得充当行为遵从证据。新增或修改每轮必跑门禁时，必须一次性实证其对权威源注入的缺陷会变红（而非仅对门禁脚本自身缺陷变红），并记录实证结果。条目来源：设计文档中的全部关键声明（经追溯矩阵保证覆盖），以及项目内既有工程规范与测试规范（`AGENTS.md`、`skill/testing/` 下的测试方法论文档等，条目中注明出处）。变更协议：条目只增不减、只紧不松；循环内新增或收紧须注明轮次与动因（引用裁决记录 ID 或审计发现）；放宽或删除条目仅允许人工执行。
3. **Backlog**：非阻塞的改进建议与纪律/规范变更提议，只进不出，不触发循环轮次，等待人工处置。
4. **争议项**：复开计数达到 2 的工作项，以及复提计数达到 2 的评审主张。记录冻结原因与双方论点摘要，供人工仲裁；循环双方不得再修改对应条目，其存在不阻塞循环终止。

**二、正文结构（依次）**
1. 背景与现状：每条现状断言附代码锚点（文件路径或符号）；未经亲自验证的内容不得陈述为事实。
2. 目标 / 非目标。
3. 决策记录（decision record）：每个关键决策记录唯一结论，以及被否选项与否因（各一至两句）。方案只保留一个；否因用于避免后续评审重复论证已完成的取舍。
4. 规范性条款（normative clauses）：全部设计约束的唯一权威定义处。逐条编号（`C-01` 起，稳定且不复用），每条原子、单一陈述、可验证，使用统一约束词（必须 / 禁止 / 应当 / 可以）。条款之外的文字均为资料性说明（informative），与条款冲突时以条款为准。
5. 术语与键名表：canonical 术语、标识符、键名的唯一出处。
6. 追溯矩阵（traceability matrix）：规范性条款 ↔ 工作项 ↔ 完成纪律条目 ↔ 验收项的映射表，用于机械检查覆盖缺口。凡要求行为变更的规范性条款，矩阵必须同时映射至少一个实现工作项与至少一个测试工作项。
7. 风险与验收：仅引用条款 ID，不复述条款内容。

**三、写作规则**
1. 单一事实源（single source of truth）：任何约束仅在其规范性条款处完整陈述一次；工作项、纪律条目、验收、风险等位置只引用条款 ID。同一约束的重复陈述视为结构违规。
2. 不得引用 review 文档中的 finding 编号（review 文档每轮清空）；跨轮动因一律引用裁决记录中的稳定 ID。
3. 文档中不保留评审与修订叙事；修订历史只存在于裁决记录。
4. 规范性条款移植既有通用规范时必须保留原作用域限定；「纯 X」「禁止一切 Y」类绝对措辞必须显式枚举例外，不得留待读者推断。

**四、入口自检**：初稿完成或每轮修订完成后必须执行，违规先修复再交付：
1. 结构检查（机械可检）：四小节齐全且字段完整；条款与工作项 ID 唯一；文档内引用全部可解析；无重复陈述；追溯矩阵覆盖全部规范性条款，关键声明均有完成纪律条目覆盖；行为变更条款均同时映射实现工作项与测试工作项。
2. 语义自检：按「评审与裁决协议」的审查维度自查一遍。

### 评审与裁决协议
设计循环由 additional task 1（评审轮）与 additional task 2（裁决轮）交替执行，直至收敛。共享定义如下：

**审查维度**：
1. 致命设计错误（按原文实施会造成难以挽回的方向性错误）；
2. 违背上面的代码职责；
3. 违背上面的功能目标和技术目标；
4. 违背「设计文档规范」；
5. 完成纪律质量缺陷：判定强度与声明类型不匹配（例如并发/竞态类声明的门禁运行在无法暴露真实交错的环境中）、关键声明没有任何条目覆盖。

**finding 纪律**：每条 finding 必须包含五个字段：位置锚点（条款 ID 或小节）；被违反的依据（任务要求 / 附文件路径的代码事实 / 目标 / 规范条款）；证据；建议修正；修复验证标准（说明如何确认已修复）。字段不全的 finding 最高定为 p3。

**severity 分级**（按后果分级，是设计循环的循环判据，不得自创等级或改变语义）：
- p0：致命错误，修正需要重构文档主干；
- p1：实施前必须修正的设计缺陷——按原文实施会走错方向或产生返工（含完成纪律质量缺陷）；
- p2：局部正确性缺陷——表述错误、引用错误、边界遗漏等，修复可依据该 finding 的修复验证标准直接确认；
- p3：非阻塞的建议或观察。

结构违规（四小节缺失、字段不全、ID 冲突、引用悬空、重复陈述等机械可检项）不参与分级，单列清单，由裁决轮无条件修复。

**裁决记录（adjudication log）**：与设计文档同目录的持久文件，命名为设计文档名 + `-adjudication.md`，append-only，仅由裁决轮写入，首轮由裁决轮创建。头部维护 `design-round: j`（评审轮计数，仅用于观察，不设上限）。每轮追加：本轮修改的条款 ID 列表；逐条裁决记录，字段为稳定 ID（`Rj-Fxx`）、主张摘要（一句）、位置锚点、裁决（采纳 / 驳回 / 部分采纳 / 因重写失效）、证据或理由、修改落点条款 ID、复提计数（re-raise count）。该文件是设计循环唯一的跨轮记忆：驳回理由、复提追踪、修改范围均以它为准。

## Task 1 AI HTML 动画生成（中级）
`template/app` 已有 demo-ai-app feature（`template/app/src/demo-ai-app/`），其中 `generateGptResponse` action（`template/app/src/demo-ai-app/operations.ts`）展示了本项目 AI action 的完整范式：登录校验 → `ensureArgsSchemaOrThrowHttpError` 做 zod 入参校验（`template/app/src/server/validation.ts`）→ 通过 OpenAI SDK 调用 LLM（API key 由 `template/app/src/demo-ai-app/env.ts` schema 校验）→ 结果保存为 `GptResponse` 实体记录 → 非订阅用户在同一事务中扣减 credits（`template/app/schema.prisma` 中 `User.credits`，默认 3，订阅判定见 `src/payment/plans.ts` 的 `SubscriptionStatus`）。operations 与页面在 `template/app/src/demo-ai-app/demo-ai-app.wasp.ts` 中以 `action()` / `query()` / `page()` 声明。现在要在此模板上新增「AI HTML 动画生成」能力（中级面试题定位）：

1. 新增一个生成 action：登录用户提交一段自然语言 prompt，服务端调用 LLM 生成一个自包含的 HTML 动画文档（单文件 HTML，可含内联 CSS/JS，不得依赖外部网络资源），并将结果返回前端。
2. 前端提供相应界面：用户输入 prompt、触发生成，并在应用内直接预览生成动画的运行效果。预览必须隔离执行：生成的任意 HTML/JS 不得访问宿主应用的 cookie、storage、DOM，也不得以宿主页面身份发起请求。
3. 每次成功生成都保存一条记录，至少包含：所属用户、prompt 原文、生成的 HTML、创建时间。用户能查看自己的历史记录列表并重新预览其中任意一条；用户只能访问自己的记录。
4. 生成动作纳入既有 credits 体系，采用与 `generateGptResponse` 相同的订阅判定与扣减规则。
5. 以下开放点由设计循环裁决并在方案中给出唯一结论：功能落在 demo-ai-app 内还是新建 feature 目录；HTML 内容存 DB 还是 S3；选用的 LLM 模型与生成 prompt 策略；预览的具体隔离机制；生成失败与 credits 不足时的交互表现；prompt 长度上限等输入约束。

你来先做个方案，写到 `docs/ai-html-animation.md` 中，先不要执行。注意：
1. 写方案前联网核对 OpenAI API 能力（模型选择、结构化/长文本输出）与 Open SaaS、Wasp 文档（docs.opensaas.sh/llms.txt、wasp.sh/llms.txt），不凭记忆断言框架与第三方 API 行为。
2. 本仓库是公开面试环境：方案的验证路径不得依赖真实付费密钥，LLM 调用相关逻辑必须能在无 `OPENAI_API_KEY` 的本地环境用 mock/测试替身验证。
3. 方案触碰 `template/app`，必须包含对 `opensaas-sh/app_diff/` 与 `template-test/app_diff/` 的同步影响评估与验证步骤（见项目原则）。
4. 初稿必须完整满足「设计文档规范」，包括头部四小节的初始化与入口自检。
5. 不要执行下面任何 additional task。

### additional task 1
你深度理解 Task 1，然后对 `docs/ai-html-animation.md` 执行一轮独立 review。你是设计循环中的**评审轮**，遵守「评审与裁决协议」及以下流程：
1. 独立性约束：在完成全部 finding 之前，禁止读取裁决记录文件与 review 文档中的既有内容。审查依据仅限本文档、设计文档、代码事实与既有工程规范。
2. 结构检查：按「设计文档规范」核对头部四小节与正文结构，违规项写入结构违规清单（不分级）。
3. 语义审查：按审查维度对设计文档全量审查。顺序：致命/架构级 → 逐条款正确性 → 表述与引用。若已确认存在 p0，完成 p0/p1 级全量扫描后可跳过表述级细审，并注明未细审范围。
4. 求证义务：涉及代码现状的 finding 必须亲自到代码中验证并附文件路径。
5. 产出：清空 `docs/ai-html-animation-review.md`，写入结构违规清单、finding 列表（每条含五字段与 severity）与分级统计。不修改设计文档与裁决记录。
6. 使用 `Please execute prompt/ai-html-animation.md Task 1 additional task 2.` 作为 prompt 启动一个新的 chat，只要启动你自己就可以结束了，不需要等待。**使用 `prompt/skill/new-claude-session.md` 中的方法来启动新的 chat。**

### additional task 2
你深度理解 Task 1 和原设计 `docs/ai-html-animation.md`，然后逐条裁决 `docs/ai-html-animation-review.md` 中的 finding。你是设计循环中的**裁决轮**，遵守「评审与裁决协议」及以下流程：
1. 一定要遵守上面的代码职责和各项原则；对每条 finding 辩证思考，到代码中求证后再裁决。
2. 先无条件修复结构违规清单中的全部违规。
3. 按 severity 从高到低逐条裁决：
  - 采纳：修改设计文档。遵守写作规则，在唯一权威条款处修改，其余位置仅同步引用；p2 的修复必须满足该 finding 的修复验证标准。
  - 驳回：必须附代码或规范证据，不得仅凭主观判断。不得通过降低 p0/p1 的 severity 规避复审；认为定级过高时按驳回处理并附证据。
  - 采纳 p0 导致正文重构时，锚定在被重写文本上的其余 finding 可裁决为「因重写失效」，不再逐条处理。
4. 对账（依据裁决记录）：
  - 与既有裁决重复且无新证据的主张：首次复提可引用原裁决驳回，但须核对锚定条款自该裁决后未变更；复提计数达到 2 时置为 disputed，写入设计文档「争议项」小节，退出阻塞集。
  - p2 finding 锚定的条款若在上一轮评审时已存在且未在上一轮裁决中修改，降级为 p3（表述级意见不应由稳定文本反复产生）。
5. p3 与降级项中有价值者写入设计文档 Backlog；禁止为 p3 扩写正文。
6. 更新裁决记录：`design-round` 加一，追加本轮逐条裁决与本轮修改的条款 ID 列表。设计文档中不留任何裁决叙事。
7. 不要修改 review 文档，保留记录方便人工 review。
8. 修订完成后执行一次「入口自检」，违规先修复。
9. 终止判定：
  - review 中存在 p0/p1 finding，且至少一条的处置不是置为 disputed：使用 `Please execute prompt/ai-html-animation.md Task 1 additional task 1.` 作为 prompt 启动一个新的 chat 复审（被驳回的 p0/p1 也须经独立复核），只要启动你自己就可以结束了，不需要等待。**使用 `prompt/skill/new-claude-session.md` 中的方法来启动新的 chat。**
  - 其余情况（无 p0/p1，或 p0/p1 均已 disputed）：设计收敛。将本循环中重复出现的 finding 模式整理为「设计文档规范」候选条目写入 Backlog（供人工采纳，不直接修改本模板），然后结束，等待人工确认后进入实现循环。

### additional task 3
你深度理解并实施 `docs/ai-html-animation.md`。你是收敛循环中的**实现轮**，与 additional task 4 的**审计轮**交替执行；该文档头部的四个固定小节（见「设计文档规范」）是循环的唯一共享状态，所有跨轮信息只能通过它传递。严格遵守以下协议：
1. 一定要遵守上面的代码职责和写代码原则。
2. 前置检查：若文档头部四小节缺失或不满足「设计文档规范」，先按规范补齐并完成初始化（分解 open 工作项、推导完成纪律条目），再开始实施；若进度账本的 round 已达到轮次预算，不再实施，在账本下方写明终止原因后直接结束，等待人工处理，不启动新的 chat。
3. 实施范围以进度账本为准：只处理状态为 open / reopened 的工作项，按顺序逐项做实质性推进，优先处理影响面大、难度高的工作项，尽量在单轮内完成多项，最好全部完成。实施中发现的计划外必要工作，必须先在账本中登记为新工作项（注明动因）再实施，禁止未登记的范围外修改。
4. **完成判定是门禁，不是自我判断**：将工作项置为 closed 的唯一方式，是执行完成纪律中与该声明类型匹配的条目所定义的门禁并取得通过，同时在工作项上挂接证据引用；证据不得落入条目的无效证据界定。若某声明在完成纪律中没有匹配条目，先按变更协议新增条目（满足四字段，注明轮次与动因）并实现对应门禁用例，再据其关闭工作项。无证据引用的 closed 状态视为协议违规。
5. 通用证据纪律：
  - 缺陷修复必须测试先行：先构造可复现失败的用例并留存失败运行记录，修复后转为通过；
  - 新增判定型用例（oracle / 状态机 / 属性测试）必须执行一次 mutation check（人工注入缺陷验证用例能够失败，随后还原）并记录；
  - 修复逃逸缺陷时，必须附同类缺陷模式的全库扫描结果；
  - 禁止以削弱门禁的方式使其通过：删除或跳过用例、放宽断言、移除登记条目均属协议违规；确有必要调整时，作为纪律变更提议登记到 Backlog，等待人工处置。
6. 收尾门禁：结束本轮前，全量执行完成纪律中执行策略为「每轮必跑」的门禁；存在未通过的门禁时，关联工作项不得置为 closed，未通过情况如实记入账本对应工作项。
7. 覆盖式更新进度账本（round 计数加一、逐项更新工作项状态与证据引用），防止信息爆炸，不要动文档里的其他内容。
8. 本轮结束时**一律**使用 `Please execute prompt/ai-html-animation.md Task 1 additional task 4.` 作为 prompt 启动新的 chat（无论你认为完成与否，都交给审计轮判定，不再自行连续启动 task 3）。只要启动就可以结束，不需要等待。**使用 `prompt/skill/new-claude-session.md` 中的方法来启动新的 chat。**

### additional task 4
你深度理解 `docs/ai-html-animation.md` 并对实现进行对抗性 review。你是收敛循环中的**审计轮**，与 additional task 3 的**实现轮**交替执行；文档头部四个固定小节（见「设计文档规范」）是唯一共享状态。**不要信任进度账本中的任何 closed 声明**，审计按以下三个阶段顺序执行，阶段一、二不得跳过：
1. 机械复验阶段：全量执行完成纪律中执行策略为「每轮必跑」的门禁，并对本轮新置为 closed 的工作项执行其证据引用对应的触发式门禁。凡复跑失败、缺少证据引用、或证据落入纪律条目无效证据界定的 closed 工作项，一律置为 reopened（复开计数加一，附失败记录或判定依据），并在账本中记为协议违规。
2. 一致性核查阶段：核查完成纪律是否被削弱（条目被删除、放宽、门禁用例被移除或跳过——如有，视为协议违规并恢复）；核查工作项证据引用与其声明类型是否匹配；核查纪律条目要求的登记事项（覆盖映射、债务登记等）与账本、代码现状三方一致。
3. 对抗审查阶段：以设计文档与完成纪律枚举的声明/危害类型为攻击清单，逐类审查本轮实现增量，而不是按 diff 走读。重点识别：按原计划未完成的项、实现错误、以及无效通过（false pass）的测试——仅断言终态而不校验过程不变量的用例、未做 mutation check 的判定型用例、在无效证据界定环境中产生的证据。
4. 发现分级：一个发现只有在能引用其违反的完成纪律条目或规范性条款、或附有可复现的失败记录时，才构成阻塞性发现，写入进度账本（复开既有工作项或登记新工作项，分配新 ID 并注明依据）；其余改进建议一律写入 Backlog，不触发循环。若发现暴露了完成纪律的覆盖缺口，按变更协议新增纪律条目——新增必须以本轮实证的缺陷为动因，禁止投机性收紧。
5. 振荡处理：复开计数达到 2 的工作项置为 disputed，将冻结原因与双方论点摘要写入争议项小节，该项退出阻塞集，等待人工仲裁。
6. 终止判定（按顺序评估，覆盖式更新账本后执行）：
  - 若不存在 open / reopened 工作项且无新的阻塞性发现：清洁审计通过。结束前将完成纪律中具备跨任务复用价值的条目，以及可沉淀入「设计文档规范」或「评审与裁决协议」的改进建议，整理为晋升建议追加到 Backlog（供人工采纳，不直接修改任何规范文件），然后直接结束，等待我人工检查，不启动新的 chat；
  - 若 round 已达轮次预算，或本轮实现轮净关闭工作项数为 0（停滞）：终止循环，在账本下方写明终止原因与遗留阻塞项摘要，直接结束等待人工处理，不启动新的 chat；
  - 其余情况：使用 `Please execute prompt/ai-html-animation.md Task 1 additional task 3.` 作为 prompt 启动一个新的 chat，只要启动你自己就可以结束了，不需要等待。**使用 `prompt/skill/new-claude-session.md` 中的方法来启动新的 chat。**
