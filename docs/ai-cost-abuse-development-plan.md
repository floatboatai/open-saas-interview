# AI 成本与滥用控制：阶段 4 开发与测试计划

## 文档状态

本文是进入实现前形成的阶段 4 计划快照，记录当时的仓库流程、TDD 策略、工作
切片和停止条件。文中的“未实现”“计划运行”和环境阻塞均指阶段 4 当时状态，
不是当前工作区状态。

计划已经执行完成。最终实现、测试数量和验证边界请以
[实施与验证证据](./ai-cost-abuse-implementation-evidence.md) 为准。

2026-07-29，用户确认保留阶段 3 完整设计并延长交付时间，因此没有为了最初
“一下午”时间盒裁剪 scheduled recovery、拒绝日志、完整 HTTP 契约或验证层。

## 1. 输入与固定范围

阶段 4 完整阅读：

- `README.md`
- `CONTRIBUTING.md`
- `template/app/AGENTS.md`
- `.github/pull_request_template.md`
- `template/app/README.md`
- `template/e2e-tests/README.md`
- [阶段 1 架构与风险清单](./ai-cost-abuse-controls.md)
- [阶段 2 运行与复现证据](./ai-cost-abuse-runtime-evidence.md)
- [阶段 3 产品与技术决策](./ai-cost-abuse-design.md)

仓库实现、路由、测试和配置是事实权威；官方文档只用于确认 Wasp/Open SaaS
契约。

阶段 4 当时现场：

| 项目     | 当时结果                            | 证明边界         |
| -------- | ----------------------------------- | ---------------- |
| 分支     | `codex/ai-cost-abuse-controls`      | 功能分支         |
| 基线     | `22c2013`                           | 本地可见基线     |
| 初始改动 | 只有 `docs/` 未跟踪                 | 当时尚无业务代码 |
| workflow | 位于 `.github/workflows-disabled`   | 不能依赖远端 CI  |
| provider | 明确只允许 mock/controlled provider | 不需要真实 key   |

## 2. 仓库开发流程

1. 先确认 `template/app` 的可运行边界；
2. 在功能分支开发；
3. 修改模板时评估 `template/e2e-tests`；
4. 实际验证 `opensaas-sh/app_diff`；
5. 用户可见配置或契约变化时评估 Astro docs；
6. PR base 使用 `main`；
7. PR 描述交代 E2E、demo app、docs 和未验证边界。

本题额外实践：

- 高风险规则采用针对性 Red–Green–Refactor；
- PostgreSQL 集成测试作为并发和事务正确性的主要证据；
- mock provider 证明调用次数和错误接线，不代表真实 OpenAI；
- 两个核心并发测试最终至少重复五轮；
- 本地验证命令、结果和证明边界写入实施证据；
- 前端只改善体验，不作为安全边界。

不属于本 PR：

- 修复或升级 Wasp CLI/package 版本契约；
- 恢复 GitHub Actions；
- 生产部署或远程数据库；
- 真实 OpenAI 和真实账单；
- runtime-only 兼容副本的依赖调整。

## 3. 阶段 3 Gate 复核

| 决策项   | 结果                                                      |
| -------- | --------------------------------------------------------- |
| 额度     | provider 前预占；成功确认；失败、超时、非法输出和过期退款 |
| 幂等     | UUID、请求摘要、唯一作用域和明确重放/冲突语义             |
| 限流     | 用户级滚动 60 秒最多 5 次准入                             |
| 并发     | 用户级最多 1 个未过期 `IN_PROGRESS`                       |
| 订阅     | 免额度，不免限流和并发                                    |
| provider | `maxRetries=0`，60 秒超时                                 |
| recovery | 120 秒 lease；每分钟 sweep；每批 100                      |
| HTTP     | 400/402/409/429/502/503/504 和稳定错误码                  |
| 隐私     | 只允许白名单元数据                                        |
| 数据模型 | `AiCall` 负责调用生命周期，`GptResponse` 只负责成功结果   |
| 测试     | 可证伪不变量和测试分层已冻结                              |

Gate 通过只授权进入开发，不证明 schema、代码或测试已经完成。

## 4. 一下午可行性审计

完整方案无法可靠地在一个下午内从零实现并完成并发、迁移、Wasp 生成和审查。
最高风险工作包括：

- 服务端测试基础设施；
- 原子额度准入；
- 幂等与并发竞态；
- 限流窗口；
- 一次性结算与恢复；
- 派生应用 migration/lockfile；
- Wasp 生成与 bundle 验证。

可选方案当时有两种：

1. 裁剪为最小额度/幂等方案；
2. 保留完整设计并延长时间。

用户选择方案 2。因此最终范围以质量和完整性为优先，不再把“一下午”作为必须
满足的验收条件。

## 5. 为什么采用针对性 TDD

适合先写 Red 的行为：

- 单额度多并发；
- 同幂等键多并发；
- 零额度 provider 次数为 0；
- RPM 边界；
- 并发上限；
- 跨用户隔离；
- 订阅用户限流；
- success/failure/recovery 一次性结算；
- stale recovery；
- provider 最多一次；
- 日志脱敏。

不强制先写 Red：

- 单纯类型声明；
- Prisma 字段映射；
- 简单 UI 文案；
- 文档；
- 无业务分支的 Wasp spec 接线。

原因是现有 Playwright 无法证明数据库并发安全，而高风险规则需要确定性、可重复
的 PostgreSQL 事务测试。TDD 应服务于风险，不机械覆盖每一行代码。

## 6. 测试分层

### A. 纯单元测试

覆盖：

- 输入和 hours 范围；
- 任务规范化和 SHA-256；
- UUID 格式；
- 订阅状态；
- `Retry-After`；
- provider 错误分类；
- 请求键生命周期；
- 审计白名单。

特点：无 Wasp、数据库、浏览器和网络。

### B. PostgreSQL 集成测试

覆盖：

- schema 约束和索引；
- 用户行锁；
- 原子额度预占；
- 幂等唯一约束；
- 滚动窗口限流；
- 并发上限；
- provider start claim；
- 成功/失败/过期结算；
- stale recovery；
- 跨用户隔离；
- Wasp/Prisma adapter。

使用明确命名的任务专用数据库；禁止连接远程、开发或生产数据库。并发测试使用
barrier，不依赖固定 sleep 制造竞态。

### C. Provider/服务契约测试

注入 counting mock provider，证明：

- 零额度不调用；
- 同键并发只调用一次；
- SDK 自动重试关闭；
- timeout 和错误映射稳定；
- provider body 不泄漏；
- finalization 未知时保留 key。

### D. Wasp Action 与中间件

覆盖：

- 必须认证；
- Action 输入/输出；
- 稳定 HTTP 状态和错误码；
- 409/429 的 `Retry-After` header；
- recovery job 的 spec 接线。

### E. 浏览器 E2E

目标覆盖：

- tasks 未加载完成时不能提交；
- loading 与冷却期间禁用；
- 同一未知结果保留 key；
- payload 变化创建新 key；
- 成功重放展示。

前提是 provider 边界完全 mock。现有依赖真实 OpenAI 的 E2E 不能作为无成本
核心 gate。

### F. 真实 OpenAI smoke

仅在用户另行授权 key 和一次受控调用时执行。本任务明确选择全程 mock，因此不
执行，也不把缺少真实调用视为失败。

## 7. 工作切片

| 切片 | 内容                               | Red/验证重点                         |
| ---: | ---------------------------------- | ------------------------------------ |
|    0 | 服务端 Vitest 与安全数据库 harness | 配置不加载客户端 Vite；拒绝不安全 DB |
|    1 | 输入、规范化和幂等身份             | hours、UUID、稳定摘要                |
|    2 | `AiCall` schema、约束和索引        | 空库与历史数据迁移                   |
|    3 | 用户级原子准入                     | 单额度 10 并发最多 1 个              |
|    4 | 幂等与 provider start claim        | 同键 10 并发只调用一次               |
|    5 | 滚动限流和并发限制                 | 第 6 次拒绝；订阅不能绕过            |
|    6 | provider adapter                   | retry=0、timeout、解析和脱敏         |
|    7 | 成功/失败结算                      | 最多一次持久化/退款                  |
|    8 | stale recovery 和后台 job          | 过期判断、批次上限、锁顺序           |
|    9 | Wasp Action、中间件和客户端        | HTTP、`Retry-After`、key 生命周期    |

每个高风险切片记录：

```text
切片：
要证明的命题：
Red 命令与观察失败：
Green 命令与结果：
重构后回归结果：
环境：
能够证明：
不能证明：
剩余阻塞：
```

## 8. 文件边界

| 领域          | 计划位置                                      |
| ------------- | --------------------------------------------- |
| 纯规则        | `template/app/src/demo-ai-app/aiCallRules.ts` |
| 数据库控制    | `aiCallDatabase.ts`、`aiCallControl.ts`       |
| Provider      | `aiProvider.ts`                               |
| 服务编排      | `aiScheduleService.ts`                        |
| 恢复          | `aiCallRecovery.ts`                           |
| 审计          | `aiCallAudit.ts`                              |
| Action        | 既有 `operations.ts`                          |
| Wasp spec/job | 既有 `demo-ai-app.wasp.ts`                    |
| 客户端键      | `aiRequestKey.ts` 与既有页面                  |
| 中间件        | `src/server/aiRetryAfterMiddleware.ts`        |
| schema        | `template/app/schema.prisma`                  |
| 测试          | 同目录 `*.test.ts`、`*.integration.test.ts`   |
| 派生应用      | 必要的 `opensaas-sh/app_diff`                 |
| 文档          | 本目录 6 份交付文档                           |

## 9. 关键测试矩阵

| 场景                         | 预期                                     |
| ---------------------------- | ---------------------------------------- |
| 1 credit，并发 10 个不同 key | 最多 1 个进入 provider，余额为 0         |
| 同一 key 并发 10 个          | 最多 1 次 provider 调用                  |
| credits=0                    | provider 次数为 0                        |
| 60 秒内已有 5 次准入         | 第 6 次返回 429 和 `Retry-After`         |
| 已有活跃调用                 | 新调用被拒绝                             |
| 两个不同用户                 | 额度、幂等、限流和并发互不影响           |
| 订阅用户                     | 不扣 credit，仍受 RPM/并发限制           |
| provider timeout             | 稳定 504，退款一次                       |
| provider 输出非法            | 稳定 502，退款一次                       |
| 成功重复请求                 | 返回既有结果，不再次调用                 |
| stale recovery               | 只处理过期调用，退款一次                 |
| 日志检查                     | 无 secret、完整 prompt/tasks 或 raw body |

## 10. 计划验证命令

示例命令：

```bash
cd template/app
./node_modules/.bin/vitest run --config vitest.server.config.ts
```

```bash
cd template/app
TEST_DATABASE_URL="<task-owned-local-test-db>" \
  ./node_modules/.bin/vitest run --config vitest.server.config.ts \
  src/demo-ai-app/aiCallControl.integration.test.ts
```

```bash
npm run lint
npm run prettier:check
git diff --check
```

```bash
cd template/app
../../tools/wasp compile
```

阶段 4 当时 Wasp wrapper 与依赖契约受阻，因此计划允许在既有固定 Wasp 0.25
兼容副本中完成生成和 migration 验证，但必须明确这不等价于原 checkout 的生产
build。

## 11. 完成门槛

### 核心实现就绪

- 单元与 PostgreSQL 集成测试通过；
- 两个核心并发测试连续五轮通过；
- provider call-count 契约通过；
- migration 在空库和历史数据测试库通过；
- lint/format 状态明确；
- 全过程不需要真实 provider。

### PR 就绪

- 核心实现门槛满足；
- Wasp compile/build 状态明确；
- E2E 状态明确；
- `app_diff` 兼容性明确；
- 文档与代码一致；
- 审查 finding 已闭环；
- 未验证层写入 PR 描述。

### 真实 provider 已验证

此门槛不属于本任务。只有用户单独授权凭据与一次有界调用后才可能满足，且不能
把一次真实调用表示为并发、账单或生产证明。

## 12. 阶段 4 当时的环境阻塞

- 原 checkout 的 Wasp dependency/CLI 契约未解决；
- wrapper 跟随未固定的 Wasp `main`；
- `.wasp/out` 缺失时，独立服务端测试无法解析生成模块；
- Wasp 0.25 没有现成服务端测试命令；
- 浏览器 hydration 存在既有 React hook 问题；
- 既有 demo AI E2E 依赖真实 OpenAI 和 Stripe。

这些是计划时的事实。后续通过独立 Vitest/PostgreSQL harness、固定兼容运行时和
mock provider 完成了可执行的低层验证，但浏览器 E2E 和生产 build 边界仍保留。

## 13. 停止条件

实现中若出现以下情况应停止并报告：

1. 阶段 3 决策自相矛盾；
2. schema、事务或测试预期需要新的产品决策；
3. 必须引入 Redis、新队列或外部服务；
4. 只有远程/开发/生产数据库可用；
5. 并发验证必须使用真实 OpenAI；
6. 竞态只能依赖固定 sleep；
7. 验证会写出批准范围；
8. 需要暴露真实凭据；
9. 用户已有改动与目标文件冲突。

## 14. 计划执行结果

阶段 4 计划已经执行：

- 切片 0–9 已落地；
- 单元、PostgreSQL、并发、Wasp 生成、bundle 和 `app_diff` 已形成证据；
- provider 测试全部使用 mock；
- 浏览器 E2E 和真实 OpenAI 仍未执行；
- 详细结果见实施证据和中文 PR 草稿。
