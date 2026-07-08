# AI Guardian 上线首测 Checklist

> 在将 AI Guardian 模块部署到 Staging/Production 环境前，请逐项核对以下清单。

---

## 一、数据库迁移

- [ ] **Prisma Migration 已在 Staging 执行**
  ```bash
  npx prisma migrate deploy
  ```
  确认 `AiAuditLog` 表和 `User` 表的 5 个新字段（`aiDailyCallCount`、`aiDailyCallDate`、`aiMonthlyCallCount`、`aiMonthlyCallMonth`、`creditsVersion`）已创建。

- [ ] **索引验证**
  使用数据库客户端（如 DBeaver / pgAdmin）执行以下查询，确认索引存在：
  ```sql
  SELECT indexname FROM pg_indexes WHERE tablename = 'AiAuditLog';
  ```
  预期至少有 5 个索引：主键 + `traceId` UNIQUE + `requestId` UNIQUE + `userId_createdAt` + `status_createdAt` + `traceId`。

- [ ] **数据兼容性**
  现有 `User` 记录的 `creditsVersion` 默认值为 `0`，`aiDailyCallDate` 默认值为空字符串。确认迁移未破坏既有数据。

---

## 二、环境变量配置

- [ ] **Production 环境变量已设置**
  在生产环境的密钥管理系统中配置以下变量：

  | 变量 | 必须 | 说明 |
  |---|---|---|
  | `AI_GUARDIAN_REDIS_URL` | 推荐 | 生产 Redis URL；不设置则降级到 DB 模式 |
  | `AI_GUARDIAN_RATE_LIMIT_PER_MINUTE` | 推荐 | 默认 5 |
  | `AI_GUARDIAN_RATE_LIMIT_PER_HOUR` | 推荐 | 默认 30 |
  | `AI_GUARDIAN_DAILY_LIMIT_FREE` | 推荐 | 默认 10 |
  | `AI_GUARDIAN_DAILY_LIMIT_PAID` | 推荐 | 默认 50 |
  | `AI_GUARDIAN_MONTHLY_LIMIT_FREE` | 可选 | 默认 100 |
  | `AI_GUARDIAN_MONTHLY_LIMIT_PAID` | 可选 | 默认 1000 |
  | `AI_GUARDIAN_COST_PER_1K_PROMPT_TOKENS` | 可选 | 默认 0.0015 |
  | `AI_GUARDIAN_COST_PER_1K_COMPLETION_TOKENS` | 可选 | 默认 0.002 |
  | `AI_GUARDIAN_LOCK_TTL_MS` | 可选 | 默认 60000 |

- [ ] **Redis 实例可用**（如使用 Redis 模式）
  - [ ] Redis 实例已创建并可正常连接
  - [ ] Redis 内存 ≥ 256MB（足以支撑滑动窗口数据）
  - [ ] 已配置 Redis 密码认证（URL 中包含密码）

---

## 三、依赖安装与构建

- [ ] **npm install 已执行**
  确认 `ioredis` 包已安装到 `node_modules`。

- [ ] **构建通过**
  ```bash
  wasp build
  ```
  确认无 TypeScript 编译错误。

---

## 四、自动化测试

- [ ] **部署前检查脚本通过**
  ```bash
  ./scripts/pre-deploy-check.sh
  ```
  确认输出 "所有检查通过"。

- [ ] **单元测试全部通过**
  ```bash
  ./scripts/run-unit-tests.sh
  ```
  确认 10 个测试用例全部 PASS。

---

## 五、冒烟测试

- [ ] **并发冒烟测试通过**
  ```bash
  AUTH_TOKEN="your_jwt_token" ./scripts/smoke-test.sh
  ```
  确认：
  - 仅 1 个相同 `requestId` 的请求返回 200
  - 其余请求返回 409（重复）或 429（限流）
  - 无 500 错误

---

## 六、生产环境验证

部署完成后，在生产环境执行以下人工验证：

- [ ] **Redis 连接确认**
  检查生产环境日志（如 Render/AWS CloudWatch），确认：
  - 出现 `"Redis connected successfully"` INFO 日志
  - **未**出现 `"Redis connection fallback activated"` WARN 日志

- [ ] **AI 调用审计日志写入**
  手动触发一次 `generateGptResponse`，然后用数据库客户端查询：
  ```sql
  SELECT * FROM "AiAuditLog" ORDER BY "createdAt" DESC LIMIT 1;
  ```
  确认 `promptTokens`、`completionTokens`、`estimatedCostUsd`、`durationMs` 均非空且非 0。

- [ ] **结构化日志输出**
  检查 stdout 日志，确认出现以下格式的 JSON 日志：
  ```json
  {"ts":"...","level":"INFO","module":"ai-guardian","action":"call_completed","traceId":"...","status":"SUCCESS","totalTokens":...}
  ```

- [ ] **Credit 扣减正确**
  查询 `User` 表，确认触发 AI 调用后 `credits` 正确减少了 1（非订阅用户）。

- [ ] **Admin 查询可用**
  以 Admin 用户身份调用 `getAiAuditLogs` 和 `getAiUsageStats`，确认返回数据正确。

---

## 七、监控与告警（推荐）

- [ ] **日志告警规则已配置**
  在日志监控平台（如 Datadog / CloudWatch / Grafana Loki）中配置以下告警：
  - `level: "ERROR" AND module: "ai-guardian"` → 严重级别告警
  - `level: "WARN" AND action: "rate_limited"` 频率 > 10/分钟 → 可能遭受攻击
  - `status: "QUOTA_EXCEEDED"` 频率 > 50/小时 → 额度配置可能需要调整

- [ ] **成本监控仪表盘**
  建议创建仪表盘展示：
  - 每日 AI 调用总量和成本趋势
  - 按用户的调用量 Top 10
  - 限流 / 额度拒绝率

---

## 八、回滚计划

如果上线后发现严重问题，执行以下回滚步骤：

1. **代码回滚**：revert AI Guardian 相关 commit，重新部署
2. **数据库回滚**（可选）：
   ```bash
   npx prisma migrate rollback
   ```
   或删除 `AiAuditLog` 表和 User 扩展字段
3. **环境变量清理**：移除 `AI_GUARDIAN_*` 环境变量
4. **依赖清理**：从 `package.json` 中移除 `ioredis`，重新 `npm install`

> 注意：回滚后，并发超扣漏洞将恢复原状。建议仅在极端情况下回滚，优先修复问题。
