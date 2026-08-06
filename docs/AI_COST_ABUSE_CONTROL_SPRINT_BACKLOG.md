# AI 成本与滥用控制 Sprint / Jira Backlog

- Sprint：AI Scheduler Cost Guard P0
- 基线：`22c2013197475e483b282c26a07c100187a52575`
- 时间盒：2 天
- 开发方法：TDD（Red → Green → Refactor）
- 权威合同：PRD v0.5、System Design v0.3、API / 数据模型设计 v0.2

## 1. Sprint Goal

为现有 `generateGptResponse` 建立一条可验证的成本治理闭环：认证请求经过有界输入、attempt 保护、幂等、原子 credit/dispatch 准入、单次 Provider 调用和原子终态收敛；同 key 重试不重复调用 Provider，崩溃和 COMMIT acknowledgement 丢失按已定义合同恢复。

## 2. Definition of Done

- P0 Jira 项全部满足验收标准，未完成项明确标记而不降级合同；
- 每个核心模块先提交失败测试证据，再实现最小代码并重构；
- Provider fake 能证明拒绝、重放和数据库恢复路径不会重复调用 Provider；
- Prisma schema、原生 CHECK/FK/索引与服务端 DTO 保持一致；
- Vitest、Prisma validate/generate、TypeScript/ESLint/Prettier 和可运行的数据库/E2E 测试均记录命令与 exit code；
- 测试环境不足时明确说明“未运行/未证明”，不得以静态检查冒充数据库并发或 E2E 通过。

## 3. Jira Issues

| Key    | Story / Task                                  | 优先级 | 依赖                 | 估时 | 状态 |
| ------ | --------------------------------------------- | ------ | -------------------- | ---- | ---- |
| AIC-01 | 建立纯逻辑测试骨架与 Provider fake            | P0     | 无                   | 1h   | DONE |
| AIC-02 | 增加 AI invocation 数据模型、约束和索引       | P0     | AIC-01               | 2h   | DONE |
| AIC-03 | 实现配置解析、双 HMAC 与 config fingerprint   | P0     | AIC-01               | 1.5h | DONE |
| AIC-04 | 实现输入上限与两阶段 Task snapshot builder    | P0     | AIC-01,AIC-03        | 1.5h | DONE |
| AIC-05 | 实现 attempt admission 与 suppression         | P0     | AIC-02,AIC-03        | 2h   | DONE |
| AIC-06 | 实现幂等重放与原子 invocation admission       | P0     | AIC-02,AIC-04,AIC-05 | 3h   | DONE |
| AIC-07 | 实现单次 Provider adapter 与错误分类          | P0     | AIC-03,AIC-04        | 1.5h | DONE |
| AIC-08 | 实现 success/failed/unknown finalizer         | P0     | AIC-02,AIC-07        | 2.5h | DONE |
| AIC-09 | 实现 COMMIT unknown 恢复、reaper 与 retention | P0     | AIC-05,AIC-06,AIC-08 | 2.5h | DONE |
| AIC-10 | 接入 Wasp Action/Queries、客户端 key 生命周期 | P0     | AIC-06,AIC-07,AIC-08 | 2h   | DONE |
| AIC-11 | 完成数据库并发、故障注入与授权测试            | P0     | AIC-02..AIC-10       | 3h   | DONE |
| AIC-12 | 运行质量门禁并整理 PR 验证证据                | P0     | AIC-11               | 1h   | DONE |
| AIC-13 | 用户可见 HTTP/Playwright 合同矩阵             | P1     | AIC-10,AIC-12        | 2h   | DONE |

状态说明：AIC-11 的 DONE 绑定本节记录的真实 PostgreSQL 16.14、两个独立 session 与故障注入测试；AIC-12 的 DONE 绑定 Linux Wasp production build、ESLint、scoped Prettier 和 lock diff 验证；AIC-13 的 DONE 绑定独立 `_ai_control_test` 数据库、deterministic OpenAI-compatible fake 与 Playwright 结果，不允许使用真实 OpenAI 调用冒充并发正确性。

## 3.1 当前执行证据（2026-08-07）

基线为 `22c2013197475e483b282c26a07c100187a52575`；以下证据在该基线上的 AI-only worktree 收集，最终发布证据以 Draft PR 中的不可变 commit SHA 为准。

| 门禁                   | 命令 / 范围                                                                     | 结果                                                             | 证明边界                                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit / contract        | `npx vitest run --config vitest.unit.config.ts`                                 | PASS（exit 0）：13 files / 79 tests                              | 证明纯逻辑、Provider fake、状态机、配置、schema 文本合同、Action/Query 授权、客户端 key、受控删除与 readiness；不证明 PostgreSQL/Wasp                                       |
| Scoped TypeScript      | `npx tsc -p tsconfig.ai-control.json --noEmit`                                  | PASS（exit 0）                                                   | 证明独立 AI control 核心模块类型；Wasp adapter 另由 Linux compile 验证                                                                                                      |
| Prisma validate        | `prisma validate --schema schema.prisma`                                        | PASS（exit 0）                                                   | 证明 Prisma schema 语法，不单独证明数据库已部署                                                                                                                             |
| Prisma generate        | `prisma generate --schema schema.prisma`                                        | PASS：5.19.1                                                     | 证明 Prisma Client 可生成                                                                                                                                                   |
| 完整依赖树             | `npm ls --depth=0`                                                              | PASS（exit 0）：OpenAI 6.49.0 / Prisma 5.19.1 / Wasp spec 0.25.0 | 绑定当前生成物和已安装依赖，不代替 Linux compile                                                                                                                            |
| PostgreSQL integration | `AI_TEST_DATABASE_URL=... npx vitest run --config vitest.integration.config.ts` | PASS（exit 0）：3 files / 25 tests                               | PostgreSQL 16.14；覆盖洪泛/窗口/订阅/retention、双 session、credit/dispatch 竞态、finalizer fault、reaper、受控删除与约束                                                   |
| 原生约束               | 查询 `pg_constraint` 的目标 schema/relation/`convalidated`                      | PASS：6 个 CHECK 均 `convalidated=true`                          | 证明约束实际安装在专用测试库，不只是检查 SQL 文本                                                                                                                           |
| Wasp 0.25 compile      | Linux `node:24-bookworm` 中运行 `@wasp.sh/wasp-cli@0.25.0 compile`              | PASS（exit 0）：SDK built / project compiled                     | 验证 Wasp Action、Queries、Jobs 和生成 SDK TypeScript；数据库缺 Wasp Auth 表产生预期 schema drift 警告                                                                      |
| Prettier               | `npx prettier --check <AIC scoped files>`                                       | PASS（exit 0）                                                   | 仅覆盖本功能代码和测试配置，不格式化用户已有 HTML animation 改动                                                                                                            |
| ESLint                 | `npm run lint`                                                                  | PASS（exit 0）：0 warning / 0 error                              | 证明当前 AI-only worktree 的全仓 ESLint 门禁通过                                                                                                                            |
| Production build       | Linux Node 24.19 / Wasp 0.25 中运行 `wasp build`                                | PASS（exit 0）                                                   | production bundle 可生成；部署仍必须提供有效 SendGrid 配置，build 成功不证明邮件实际送达                                                                                    |
| Playwright             | `npm run e2e:ai-control`                                                        | PASS（exit 0）：4 tests                                          | 空 PostgreSQL 16 + Wasp 0.25 Compose；global setup 等待 readiness 并预热真实 signup；覆盖 200/402/409/422/429/503、key 生命周期和 replay；Provider dispatch 仅命中本地 fake |

真实数据库测试只读取 `AI_TEST_DATABASE_URL`，数据库名必须以 `_ai_control_test` 结尾，并在连接后再次核对 `current_database()`；禁止回退到应用 `DATABASE_URL`、禁止 `TRUNCATE`。本轮使用 Docker 容器 `awai-ai-control-postgres`、`postgres:16-alpine`、数据库 `awai_pr_ai_control_test`，并从两个 `PrismaClient` 读取不同 `pg_backend_pid()` 证明独立 PostgreSQL session。

本轮保留了可复现的 Red → Green 顺序：先观察到缺失模块、response ID invariant、快速幂等 attempt 关联、disabled 配置、数据库错误分类、cursor/filter、测试库门禁和 SDK 配置透传测试失败，再补最小实现并运行全量回归。真实 PostgreSQL 首轮 Red 进一步暴露 advisory lock 的 PostgreSQL `void` 无法由 Prisma 反序列化；将锁 SQL 改为返回 `1::int AS locked` 后，9 个 integration tests 全部 Green。

Wasp 0.25 Linux 验证使用 Node 24.19.0。Node 22 首轮被 CLI 的 `>=24.14.1` 要求拒绝；升级到 Node 24 后，compile 又暴露模板依赖范围、测试类型推断和 custom API handler context 合同，修复后 Action、Queries、Jobs、readiness API 与 SDK 均成功生成。为满足 Wasp production build，邮件 provider 从故意阻断生产构建的 `Dummy` 改为 `SendGrid`；部署仍必须提供有效 API key 与已验证 sender，不能把 build 成功表述为邮件 E2E。

## 4. Story Acceptance Criteria 与 TDD 顺序

### AIC-01 测试骨架

- Provider fake 记录 dispatch 次数、可阻塞、可返回成功/明确失败/输出非法/结果未知；
- 故障注入点覆盖 admission commit、Provider 返回后、finalizer commit；
- Red：不存在实现时测试失败；Green：最小 adapter seam 通过。

### AIC-02 数据模型

- 新增 `AiInvocation`、`AiInvocationAttempt`、`AiAttemptSuppressionBucket` 与三个枚举；
- `(userId, operation, idempotencyKey)` 唯一；三个 AI User FK 使用 `Restrict`；response FK 使用 `Restrict`；
- 包含用户/管理员 cursor、in-flight、dispatch、reaper、attempt 和 retention 所需索引；
- 原生 SQL CHECK 覆盖 `credits >= 0`、状态/response、credit/status、hash/key/fingerprint 和数值边界；
- Red：非法状态组合和直接 `User.delete` 测试失败；Green：数据库拒绝非法写入。

### AIC-03 配置、hash 与 readiness

- 严格 Base64 解码，实际密钥至少 32 bytes，key ID 非空；
- payload hash 只包含 `operation + hours`；execution hash 包含冻结 Task 和执行配置；
- secret proof 与 canonical config tuple 生成 64 位小写 hex fingerprint；
- expected fingerprint 不匹配时 readiness=false；
- Red：顺序/配置漂移测试失败；Green：canonical 化与稳定 hash 通过。

### AIC-04 输入与 Task snapshot

- `hours` 为 1–24 整数；Task 1–10；description≤500；time≤32；总字段≤5,320；canonical UTF-8≤16 KiB；
- 先读取最多 11 条长度元数据，通过后在同一 repeatable-read snapshot 读取最多 10 条正文；
- `createTask.description` 和 `updateTask.time` 在入口同步限制；
- 所有越界返回 422，Provider calls=0。

### AIC-05 Attempt admission

- 滑动 60 秒、每用户 30 attempts；取得 user lock 后使用 `clock_timestamp()`；
- 限额内创建 `RECEIVED` attempt；超限不逐条写，只 best-effort 聚合 UTC 分钟 bucket；
- 明确 timeout 的 busy 更新必须带 `invocationId IS NULL AND outcome=RECEIVED`；
- 日志写入失败时停止后续流程。

### AIC-06 Invocation admission

- 已有 invocation 在读取 Task 前决定 replay/conflict/in-progress/terminal；
- 新请求固定 `user -> global` advisory lock，取锁后读取数据库时间；
- 同一事务完成 in-flight/dispatch 限额、credit 条件预留、`RUNNING` 创建和 attempt 关联；
- credit=1 两个不同 key 并发最多一个成功；相同 key 并发只有一条 invocation/dispatch。

### AIC-07 Provider adapter

- 固定 allowlist 模型、temperature、2,000 completion tokens、45 秒 timeout、`maxRetries=0`；
- frozen snapshot 是唯一输入来源；
- request ID/usage 缺失保存 null；
- 一次逻辑 dispatch 最多一次 fake HTTP call；错误分类与 credit policy 一致。

### AIC-08 Finalizer

- 状态、response、creditStatus、User credit 与 attempt 收尾在同一短事务；
- 初始未锁到 `RUNNING` 时回读数据库终态；锁到后 CAS=0 回滚并触发 invariant 告警；
- Provider 成功但 reaper 已保存 unknown 时返回 unknown，不返回本地结果；
- finalizer 只允许有界 DB-only retry，不重调 Provider。

### AIC-09 恢复与后台任务

- admission COMMIT unknown 按 key/leaseOwner 回读；finalizer 按 invocation/预生成 response ID 回读；
- reaper 每分钟处理过期 RUNNING，使用 `FOR UPDATE SKIP LOCKED`，不调用 Provider；
- retention 每日分批清理 30 天前 attempt/bucket，不删除 invocation/response；
- finalizer/reaper/retention 的 row-lock、statement、transaction timeout 与重试上界可测试、可观测。

### AIC-10 Wasp 与客户端

- Action 输入变为严格 `{ hours, idempotencyKey }`，返回稳定 envelope；
- 新增单次状态、用户列表和管理员列表 Query，owner 条件进入数据库 where，管理员服务端鉴权；
- 客户端同一意图在网络错误、busy、credit、限流、并发、disabled、输入超限时复用 key；
- 已保存成功响应缺失/非法返回 `AI_STORED_RESPONSE_INVALID`，不得重调 Provider。

### AIC-11/AIC-12 证明

- Vitest 覆盖 serializer、hash、limits、状态决策、错误映射、key 生命周期与 fake Provider；
- PostgreSQL 使用至少两个独立连接，覆盖唯一约束、credit 并发、admission TOCTOU、finalizer/reaper 和 COMMIT fault injection；
- P0 不使用真实 OpenAI：核心并发和故障恢复由可控 Provider fake + 真实 PostgreSQL 证明；
- 所有证据绑定基线/最终 commit SHA、数据库版本、OpenAI SDK lockfile 版本和 exit code；
- 用户可见 200/402/409/422/429/503 与成功重放进入 AIC-13；必须使用与生产不可混淆的 deterministic Provider/HTTP stub，并同时验证服务器确实未访问真实 OpenAI。

## 5. Sprint Cut Line

不能后移：AIC-01 至 AIC-09 的正确性合同、AIC-10 的生成 Action/状态 Query、AIC-11 的核心并发与故障注入。

时间不足可后移：管理员 UI、attempt 明细 UI、货币成本估算、通用 Gateway、动态全局 kill switch、分区归档。后移功能不得通过放宽幂等、额度、状态机或测试合同换取。
