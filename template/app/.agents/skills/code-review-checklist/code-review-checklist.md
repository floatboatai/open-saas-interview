# Code Review Checklist — 生产级防御性代码审查规则

> 提炼自 AI Guardian 模块的两轮评审（18 项问题），适用于所有涉及并发控制、状态管理、外部服务集成的后端代码审查。

---

## 一、并发安全与原子性 (Concurrency Safety)

### Rule 1.1: 分布式锁必须使用唯一 Token
**触发词**: `SET NX`, `distributed lock`, `Lua release`

每次 acquire 必须生成唯一 token（如 `randomUUID()`），释放时通过 Lua 脚本校验 token 匹配后才删除。
常量 value 会导致 TTL 过期后误删他人锁。

```
❌ redis.set(key, "LOCKED", "PX", ttl, "NX")  // 所有锁相同 value
✅ redis.set(key, randomUUID(), "PX", ttl, "NX")  // 每次唯一 token
```

### Rule 1.2: 数值递减必须有数据库层下界保护
**触发词**: `decrement`, `credits - 1`, `count - 1`

任何 `decrement` 操作的 WHERE 子句必须包含 `> 0` 条件，防止并发穿透导致负数。
应用层的 `if (credits > 0)` 检查在并发下不可靠。

```
❌ UPDATE SET credits = credits - 1 WHERE id = ?
✅ UPDATE SET credits = credits - 1 WHERE id = ? AND credits > 0
```

### Rule 1.3: 跨时间窗口操作必须携带时间快照
**触发词**: `rollback`, `decrement count`, `惰性重置`, `跨日`

当 enter() 和 exit() 可能跨越日期/月份边界时，rollback 必须检查时间标记一致性。
无条件 decrement 可能将新窗口的计数减至负数。

```
❌ UPDATE SET dailyCount = dailyCount - 1 WHERE id = ?
✅ UPDATE SET dailyCount = dailyCount - 1 WHERE id = ? AND dailyDate = today AND dailyCount > 0
```

---

## 二、外键与 Schema 约束兼容性 (FK & Schema Constraints)

### Rule 2.1: 占位/临时记录必须满足外键约束
**触发词**: `placeholder`, `pending`, `PROCESSING`, `__temp__`

向有外键约束的表写入占位记录时，关联字段必须使用真实值而非 dummy string。
`"__pending__"` 等假值会被 FK 约束拒绝（P2003），而非触发预期的 UNIQUE 冲突（P2002）。

```
❌ userId: "__pending__"  // FK violation → P2003
✅ userId: actualUserId   // 满足 FK，UNIQUE 约束正常工作
```

### Rule 2.2: 新增表字段必须同步更新 Seed 脚本
**触发词**: `schema.prisma`, `migration`, `ALTER TABLE`, `new column`

每次修改 schema 新增字段后，必须检查：
- [ ] Seed 脚本（如 `dbSeeds.ts`）是否包含新字段
- [ ] Mock 数据类型（如 `Omit<User, "id">`）是否兼容
- [ ] Fixture/Factory 是否更新

### Rule 2.3: 删除冗余索引前先确认唯一约束隐含索引
**触发词**: `@@index`, `@unique`, `CREATE INDEX`

`@unique` 在 PostgreSQL 中自动创建 B-tree 索引，同字段的 `@@index` 完全冗余。

---

## 三、执行顺序与因果链 (Execution Order)

### Rule 3.1: 结算操作必须先于审计记录
**触发词**: `exit()`, `settle`, `record audit`, `结算顺序`

结算（扣款/回滚）必须在审计日志之前执行。
先记录后结算 → 结算失败时审计日志显示 SUCCESS（计费漏洞）。

```
❌ record(SUCCESS) → settle() 失败 → 审计黑洞
✅ settle() → record(SUCCESS)  // 结算失败时 record 不执行或降级为 ERROR
```

### Rule 3.2: 关键操作失败时仍须保证审计可追踪
**触发词**: `catch`, `finally`, `audit log`, `审计黑洞`

当 try-catch 中有多个关键步骤时，每个步骤的失败都应产生审计痕迹。
不能因为步骤 A 失败就跳过步骤 B（审计记录），否则产生审计黑洞。

```
❌ try { settle(); record(); } catch { log_error() }
   // settle 失败 → record 被跳过 → 无审计记录

✅ let settleError = null;
   try { settle(); } catch(e) { settleError = e; }
   record(settleError ? ERROR : input.status);  // 始终记录
```

---

## 四、API 契约完整性 (API Contract)

### Rule 4.1: 错误响应必须携带结构化 data
**触发词**: `HttpError`, `error response`, `status code`

后端抛出错误时，必须通过 `data` 参数传递结构化信息（错误码、重试时间等），
不能仅传 message 字符串——前端需要程序化区分不同错误类型。

```
❌ throw new HttpError(429, "Too many requests")
✅ throw new HttpError(429, "Too many requests", { code: "RATE_LIMITED", retryAfterSeconds: 30 })
```

### Rule 4.2: 后端新增状态码必须同步前端处理
**触发词**: `new status code`, `429`, `409`, `402`

每次后端新增 HTTP 状态码，必须检查前端是否有对应的 UX 处理。
未处理的状态码会 fallback 到通用错误提示，用户体验差。

```
Checklist:
- [ ] 前端 catch 中是否有该 statusCode 的专用分支
- [ ] 用户是否能看到有意义的引导（重试倒计时、跳转定价页等）
```

### Rule 4.3: 新增枚举值必须同步所有消费方
**触发词**: `enum`, `status`, `switch`, `AiCallStatus`

向枚举中添加新值（如 `PROCESSING`）时，必须搜索并更新所有消费方：
- [ ] 类型常量定义
- [ ] Zod Schema enum
- [ ] switch/case 语句
- [ ] Admin 查询筛选条件
- [ ] 统计聚合逻辑

---

## 五、资源生命周期 (Resource Lifecycle)

### Rule 5.1: 模块级单例必须在 HMR 重载时清理
**触发词**: `singleton`, `module-level`, `initRedis`, `new Redis`

开发模式下 Vite/Wasp HMR 会重新执行模块代码，模块级单例（Redis 连接、DB 连接池）
必须在初始化前 disconnect 旧实例，否则连接泄漏。

```
❌ let instance = null;
   function init() { instance = new Client(); }

✅ let instance = null;
   function init() {
     if (instance) instance.disconnect();  // 清理旧实例
     instance = new Client();
   }
```

### Rule 5.2: 大数据量查询必须有 take/limit 上限
**触发词**: `findMany`, `SELECT *`, `聚合`, `统计`

所有可能返回大量记录的查询必须设置 `take` 上限，防止 OOM。
后续可优化为数据库层聚合（GROUP BY）。

---

## 六、类型安全 (Type Safety)

### Rule 6.1: 禁止使用 `as never` 绕过类型检查
**触发词**: `as never`, `as any`, type assertion

`as never` 完全绕过编译期类型检查，运行时才暴露 TypeError。
至少使用 `as unknown as TargetType` 保留结构兼容性检查。

```
❌ context.entities.User as never
✅ context.entities.User as unknown as UserDelegate
```

---

## 七、测试覆盖完整性 (Test Coverage)

### Rule 7.1: 新增模块必须同步产出单元测试
**触发词**: `new module`, `operations`, `query`, `action`

每个新增模块/操作必须配套测试文件，覆盖：
- [ ] Happy Path（正常放行）
- [ ] Sad Path: 权限拒绝（401/403）
- [ ] Sad Path: 各拦截条件（限流、额度、幂等）
- [ ] 边界 Case: 分页计算、时间范围、空数据
- [ ] Mock 完整性: 所有外部依赖（Redis、Prisma delegate）必须 Mock

### Rule 7.2: Mock delegate 必须与接口定义同步
**触发词**: `mock delegate`, `createMock`, `vi.fn()`

当接口新增方法（如 `delete`）时，所有测试中的 mock delegate 必须同步新增对应 mock 方法。

---

## 快速检查清单 (Quick Checklist)

在提交代码前，逐项检查：

```
□ 并发安全: 锁有唯一 token? 递减有 > 0 保护? 跨时间窗口有时间标记检查?
□ Schema 兼容: 占位记录满足 FK? Seed 脚本同步? 索引无冗余?
□ 执行顺序: 结算先于审计? 失败路径仍有审计记录?
□ API 契约: 错误有结构化 data? 新状态码前端处理? 枚举值全同步?
□ 资源管理: 单例 HMR 清理? 大查询有 limit?
□ 类型安全: 无 as never/as any? 类型断言可追溯?
□ 测试覆盖: 新模块有测试? Mock 与接口同步?
```
