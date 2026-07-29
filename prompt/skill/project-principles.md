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
