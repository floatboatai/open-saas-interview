# AI 成本与滥用控制：阶段 2 运行与复现证据

## 文档定位

本文保存阶段 2 和阶段 2.1 对改造前基线的实际运行、环境解阻和问题复现证据。
执行日期为 2026-07-29。

证据固定到基线提交 `22c2013` 及当时创建的兼容运行时，不描述当前未提交实现。
第 1–5 节记录首次运行阻塞，第 6–10 节记录解阻后的最终复现；冲突时以后者
为准。

相关文档：

- [阶段 1 架构与风险清单](./ai-cost-abuse-controls.md)
- [阶段 3 产品与技术决策](./ai-cost-abuse-design.md)
- [阶段 5–9 实施与验证证据](./ai-cost-abuse-implementation-evidence.md)

## 1. 固定环境

| 项目          | 实际值                                      | 证据边界                  |
| ------------- | ------------------------------------------- | ------------------------- |
| 工作目录      | `/Users/guang/projects/open-saas-interview` | 只证明命令位置            |
| 分支          | `codex/ai-cost-abuse-controls`              | 只证明本地分支            |
| 基线 HEAD     | `22c2013`                                   | 复现对象                  |
| 主机          | macOS 26.5.2 arm64                          | 本次运行环境              |
| 主机 Node/npm | Node 22.23.1 / npm 10.9.8                   | 不满足当时开发版 Wasp CLI |
| 隔离 Node/npm | Node 24.14.1 / npm 11.11.0                  | 只用于临时兼容运行时      |
| Docker        | client/server 29.6.2                        | daemon 可用               |
| PostgreSQL    | 16，任务专用容器，端口 15435                | 非开发/生产数据库         |
| 应用声明      | Wasp `^0.25.0`                              | 来自基线 spec             |
| 仓库 wrapper  | 当时解析到 Wasp 0.26.0 开发版               | wrapper 未固定 commit     |
| 对照 CLI      | Wasp 0.25.0                                 | 可运行但依赖契约需对齐    |
| provider      | 本地受控 503 server                         | 无真实 OpenAI 请求        |

只记录环境变量名称，不记录真实值：

- `DATABASE_URL`
- `JWT_SECRET`
- `OPENAI_API_KEY`
- `STRIPE_API_KEY`
- `STRIPE_WEBHOOK_SECRET`

用于本地 provider 的 key 是虚构占位符，base URL 指向本地受控服务。

## 2. 首次启动结果

### 数据库

- Docker daemon 可访问；
- 任务专用 PostgreSQL 16 容器健康；
- 数据库连接成功；
- 初次沙箱 socket `EPERM` 属于执行权限边界，不是产品回归。

### Wasp 工具链

首次运行发现两项环境问题：

1. 主机 Node 版本不满足当时 wrapper 拉取的开发版 Wasp；
2. 仓库声明 Wasp 0.25，但 wrapper 跟随未固定的 `main`，生成契约已经漂移。

因此原 checkout 无法直接形成可信运行证据。阶段 2 没有把工具链失败归类为 AI
业务缺陷，也没有修改仓库依赖来绕过问题。

### 浏览器

临时兼容运行时能够提供 HTTP 页面，但出现既有 React hydration
`Invalid hook call`。因此阶段 2 不声称完成可交互浏览器 E2E。

## 3. 首次验证边界

首次运行只证明：

- 数据库和 Docker 前置条件可建立；
- Wasp wrapper、Node 和应用依赖存在兼容性阻塞；
- 该阻塞发生在 AI Action 和 provider 路径之前。

首次运行不证明：

- 零额度请求进入 provider；
- 并发请求绕过额度；
- 重复请求产生多次调用；
- provider 重试次数；
- credits 或 `GptResponse` 的实际变化。

因此继续执行阶段 2.1 的受控解阻。

## 4. 兼容运行时

为保留原仓库不变，阶段 2.1 在任务专用临时目录中建立兼容副本：

- 固定 Wasp 0.25.0；
- 使用隔离 Node 24；
- 连接任务专用 PostgreSQL；
- 使用本地受控 OpenAI-compatible 503 endpoint；
- 不使用真实 API key；
- 不修改系统 Node/npm；
- 不把临时依赖调整当作仓库修复。

兼容运行时成功完成：

- Wasp compile/start；
- 数据库迁移；
- 注册、登录和 `/auth/me`；
- 四次受认证 Task Action；
- 直接调用 `generate-gpt-response` Action。

这证明服务端、认证、Prisma 和 Task Action 链路可运行，不证明浏览器 hydration
或真实 OpenAI 成功路径。

## 5. 受控 provider 设计

本地 provider：

- 实现 OpenAI-compatible `/v1/chat/completions`；
- 固定返回 HTTP 503；
- 记录请求总数和最大并发数；
- 不接触公网 OpenAI；
- 不接受真实凭据；
- 不模拟成功响应，因此不会触发基线的扣额度事务。

使用 503 的目的，是证明请求是否越过 provider 边界以及 SDK 是否自动重试，
不是证明真实 OpenAI 会接受、计费或返回相同错误。

## 6. 复现矩阵

| 场景       | 输入                                                     | 观察结果                                                              | 数据库结果                      |
| ---------- | -------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------- |
| 零额度     | 用户 B，credits=0，1 次 Action                           | 1 次服务端 provider 路径，3 次 provider HTTP 尝试，最终 503           | credits 仍为 0，`GptResponse` 0 |
| 单额度并发 | 用户 C，credits=1，2 个并发 Action                       | 每轮 2 次服务端进入，6 次 provider HTTP，最大并发 2；重复两轮稳定出现 | credits 仍为 1，`GptResponse` 0 |
| 同内容重复 | 同用户、同 session、相同 `{ hours: 1 }`，2 个并发 Action | 2 次独立进入，6 次 provider HTTP，无幂等拒绝                          | credits 不变，`GptResponse` 0   |

总计：

- 7 次 Action 到达 provider 路径；
- 21 次受控 provider HTTP 尝试；
- 7 次 Action 最终返回 503；
- 0 次真实 OpenAI 请求；
- 0 条 `GptResponse`；
- 0 次基线扣额度事务。

## 7. 运行证据

### R1：数据库与认证链路可用

三个虚构用户完成注册、登录和 `/auth/me`，四个 Task Action 返回 HTTP 200。

证明：

- 生成服务端可启动；
- session bearer token 可用；
- Prisma 可连接任务专用数据库；
- Task Action 已接通。

不证明：

- 浏览器交互；
- AI 成功生成；
- 真实 provider。

### R2：零额度请求越过 provider 边界

零额度用户的一次 Action 触发服务端 provider 日志，并由 SDK 向本地 503
endpoint 发出 3 次请求。

证明：

- 基线在额度判断前进入 provider；
- SDK 默认重试会放大一次 Action；
- provider 失败时没有持久化调用审计。

不证明：

- 真实 OpenAI 接受或计费；
- provider 成功后最终一定返回 402。

### R3：单额度并发请求同时进入 provider

同一用户同时提交两个请求，连续两轮都观察到最大 provider 并发数 2。

证明：

- 基线缺少 provider 前的原子额度准入；
- 页面 loading 不是服务端并发边界。

不证明：

- provider 成功后的负额度；
- 会写入几条成功结果；
- 生产数据库的竞态概率。

### R4：相同请求没有服务端幂等

两个相同 payload 的并发 Action 被独立执行，没有发送或返回幂等键。

证明：

- 基线没有有效的服务端去重；
- 相同意图可产生多次 provider 工作。

不证明：

- 成功路径一定重复持久化；
- 浏览器网络库的所有重试行为。

### R5：失败调用没有持久化审计

21 次受控 provider HTTP 尝试后仍没有 `GptResponse` 或独立调用记录。

证明：

- 基线数据模型无法审计该失败路径；
- 只能依赖进程日志观察。

不证明：

- 仓库外部是否配置了日志采集器；
- 外部日志保留策略。

## 8. 根因关联

运行时顺序与阶段 1 静态代码一致：

1. Action 认证并加载 Tasks；
2. 输出 provider 调用日志；
3. OpenAI SDK 发出初始请求和两次 503 重试；
4. 错误在订阅检查、额度判断和结果事务之前向外抛出。

并发和重复请求没有：

- 请求键；
- `IN_PROGRESS` 记录；
- 原子额度条件；
- 用户级速率限制；
- 用户级并发限制；
- provider start claim。

因此每个 Action 都能独立进入 SDK。

## 9. 环境与产品分类

| 分类           | 结论                                                                  |
| -------------- | --------------------------------------------------------------------- |
| 环境/工具链    | 通过临时 Wasp 0.25 兼容运行时解阻；原仓库 wrapper 契约仍未修复        |
| 浏览器         | hydration 问题存在，不归类为本题 AI 产品缺陷                          |
| 数据库/认证    | 在任务专用 PostgreSQL 上可运行                                        |
| 外部 provider  | 使用本地受控 503，未使用真实 OpenAI                                   |
| 已证明产品问题 | provider-before-quota、并发准入、重复准入、SDK 重试放大、失败审计缺失 |
| 未证明产品结果 | 负额度、重复成功结果、真实 token/成本、生产竞态                       |

## 10. 阶段 2 结论

环境已解阻到足以进入阶段 3：

- 三个核心滥用场景都在 provider 边界取得稳定证据；
- 单额度并发场景重复两轮；
- 明确区分环境故障和产品缺陷；
- 没有使用真实 API key 或真实 OpenAI。

阶段 2 不是完整成功 smoke：

- 没有真实 provider 成功；
- 没有可交互浏览器 E2E；
- 受控失败无法证明成功后的 credits 和 `GptResponse` 竞态结果；
- 本地证据不代表生产行为。

这些边界不阻止设计 provider 前准入、原子额度、幂等、限流、并发和调用日志，
但必须继续在 PR 说明中如实披露。
