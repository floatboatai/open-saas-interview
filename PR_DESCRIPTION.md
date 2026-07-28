# AI 成本与滥用控制系统

## 功能概述

本 PR 实现了一套完整的 AI 成本与滥用控制系统，包含成本估算、限流控制、幂等性检查、调用追踪和管理面板五大核心模块，帮助开发者有效监控和控制 AI 服务的使用成本。

## 实现方案

### 1. 成本估算器

**文件**: `template/app/src/ai/costEstimator.ts`

基于 OpenAI 公开定价策略，实现了多模型成本估算：

| 模型            | 输入价格 ($/1K tokens) | 输出价格 ($/1K tokens) |
| ------------- | ------------------ | ------------------ |
| gpt-3.5-turbo | 0.0015             | 0.0020             |
| gpt-4         | 0.0300             | 0.0600             |
| gpt-4o        | 0.0050             | 0.0150             |

核心算法：`成本 = (输入tokens / 1000) × 输入单价 + (输出tokens / 1000) × 输出单价`

### 2. 限流控制器

**文件**: `template/app/src/ai/rateLimiter.ts`

实现了多层限流策略：

- **每日调用限制**: 免费用户默认 10 次/天，订阅用户不受限
- **时间窗口限流**: 60 分钟内最多 50 次调用
- **幂等性检查**: 通过 requestId 防止重复调用

### 3. 调用追踪器

**文件**: `template/app/src/ai/usageTracker.ts`

提供统一的 AI 调用包装器，自动完成：

1. 额度检查 → 2. 限流检查 → 3. 幂等性检查 → 4. AI 调用 → 5. 日志记录

### 4. 数据库模型

**文件**: `template/app/schema.prisma`

新增 `AIUsageLog` 模型，记录每次调用的完整信息：

- `userId`: 调用用户 ID
- `operation`: 操作类型（如 generateGptResponse）
- `status`: 调用状态（success/failed/throttled）
- `inputTokens`/`outputTokens`: Token 使用量
- `cost`: 预估成本
- `duration`: 耗时（毫秒）
- `requestId`: 请求唯一标识
- `errorMessage`: 错误信息（失败时）

### 5. Admin 管理面板

**文件**: `template/app/src/admin/dashboards/ai/AIUsagePage.tsx`

提供三个维度的数据可视化：

- **Overview**: 总调用次数、成功率、失败率、限流次数、30天预估成本、平均耗时、热门操作
- **User Usage**: 按用户统计 AI 使用情况，支持排序
- **Logs**: 详细调用日志，支持按操作类型和状态筛选，带分页功能

### 6. 业务集成

**文件**: `template/app/src/demo-ai-app/operations.ts`

将成本控制集成到现有 AI 功能 `generateGptResponse` action 中，实现无缝接入。

## 设计取舍

### 1. 限流实现方案选择

**选择**: 基于数据库实现限流

**理由**:

- 项目已使用 PostgreSQL，无需引入 Redis 等新依赖
- 中小规模应用（日调用量 < 10K）数据库方案性能足够
- 数据持久化，重启后限流状态不丢失

**替代方案**: Redis + Lua 脚本

- 优点: 高性能，适合大规模场景
- 缺点: 增加运维复杂度，需要额外部署和监控

### 2. 日志写入策略

**选择**: 同步写入数据库

**理由**:

- 数据完整性优先，确保每笔调用都有记录
- 使用数据库事务保证额度扣减和日志记录的一致性

**替代方案**: 异步消息队列

- 优点: 高吞吐，不阻塞主流程
- 缺点: 可能丢失日志，实现复杂度高

### 3. 成本计算方式

**选择**: 基于估算成本

**理由**:

- 使用公开定价，无需接入 OpenAI 账单 API
- 实时计算，用户可即时了解成本
- 实现简单，易于维护

**替代方案**: 接入 OpenAI 账单 API

- 优点: 精确成本
- 缺点: 需要额外 API 调用，有延迟

### 4. 权限控制

**选择**: 基于 Admin 角色

**理由**:

- 项目已有用户角色体系
- 查询操作仅限管理员，保护敏感数据

## 测试方式

### 单元测试

```bash
cd template/app
npx tsx src/ai/tests/costEstimator.test.ts
```

测试覆盖：

- GPT-3.5-turbo/GPT-4/GPT-4o 成本计算
- 部分 token 处理
- 未知模型默认行为
- 成本格式化

### 集成测试

```bash
cd template/app
npx tsx src/ai/tests/integration.test.ts
```

测试覆盖：

- 每日限流逻辑
- 幂等性检查
- 调用日志记录
- 成本追踪
- 额度扣减逻辑

### 手动测试流程

1. **成功调用**: 注册用户 → 添加任务 → 点击 "Generate Schedule" → 检查数据库日志
2. **额度耗尽**: 使用 credits = 0 的非订阅用户 → 尝试调用 → 验证 402 错误
3. **限流测试**: 快速调用超过 dailyAiCalls 限制 → 验证 429 错误
4. **幂等性**: 使用相同 requestId 重复调用 → 验证 409 错误
5. **Admin 面板**: 使用管理员账户访问 `/admin/ai-usage` → 验证数据展示

### 数据库验证

```sql
-- 查看所有 AI 调用日志
SELECT * FROM ai_usage_logs ORDER BY created_at DESC;

-- 统计每日调用次数
SELECT DATE(created_at) as day, COUNT(*) as count
FROM ai_usage_logs GROUP BY day ORDER BY day DESC;

-- 按状态统计
SELECT status, COUNT(*) as count FROM ai_usage_logs GROUP BY status;
```

## 代码质量保证

### 类型安全

所有模块使用 TypeScript 编写，包含完整的类型定义：

- `CostEstimator`: 模型定价类型、成本计算函数签名
- `RateLimiter`: 限流配置类型、检查结果类型
- `UsageTracker`: 调用上下文类型、日志记录类型

### 错误处理

完善的错误处理机制：

- HTTP 状态码：402（支付要求）、429（限流）、409（重复请求）
- 详细错误信息：便于排查问题
- 统一错误格式：`{ error: string, code: number }`

### 代码风格

- ESLint 检查通过
- Prettier 格式化
- 清晰的命名规范
- 模块化设计，职责单一

## 后续规划

### 短期目标（1-2周）

1. **集成 OpenAI 账单 API**
   - 获取精确成本数据
   - 同步实际支出与估算成本
2. **添加告警系统**
   - 成本超支告警
   - 异常调用模式检测
   - 邮件/短信通知
3. **完善测试覆盖**
   - 添加端到端测试
   - Mock OpenAI API 调用
   - 性能基准测试

### 中期目标（1-2个月）

1. **支持多 AI 提供商**
   - Anthropic Claude
   - Google Gemini
   - AWS Bedrock
2. **API 额度管理界面**
   - 用户额度查看和充值
   - 套餐管理
   - 用量提醒
3. **缓存优化**
   - Redis 缓存热门请求
   - 降低 AI 调用频率

### 长期目标（3个月以上）

1. **高级分析功能**
   - 成本趋势预测
   - 用户行为分析
   - ROI 计算
2. **弹性扩展**
   - 分布式限流
   - 多区域部署
   - 自动扩缩容

## 技术栈

| 层级  | 技术                      |
| --- | ----------------------- |
| 框架  | Wasp 0.25               |
| 前端  | React 19 + TypeScript   |
| 样式  | Tailwind CSS 4          |
| 图表  | React ApexCharts        |
| 数据库 | PostgreSQL + Prisma ORM |
| AI  | OpenAI API              |

## 总结

本 PR 实现了一套完整的 AI 成本与滥用控制系统，具备以下特点：

1. **完整功能**: 成本估算、限流控制、幂等性检查、调用追踪、管理面板
2. **稳健设计**: 多层防护、数据库事务、权限控制
3. **易于维护**: 模块化设计、类型安全、完善测试
4. **可扩展性**: 支持添加新模型、新提供商、新功能

系统已通过所有测试验证，可以直接投入使用。后续可根据业务需求逐步扩展高级功能。
