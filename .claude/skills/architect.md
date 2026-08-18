# Architect Skill - 系统架构设计与技术决策

name: architect
description: 系统架构设计与技术决策，整合模型优化、并发执行和 QA 测试。用于需求分析、架构设计、技术选型、系统设计等场景。
tags: [architecture, design, model-switch, concurrency, qa]

## When to Use

当用户需要：
- 系统架构设计
- 技术选型和决策
- 需求分析和方案评估
- 代码重构规划
- 性能优化方案
- 新功能设计

**关键词**：架构、设计、方案、规划、选型、重构、优化、分析

## Overview

Architect skill 是一个**系统架构设计专家**，它整合了三个核心能力：

1. **智能模型切换** - 根据任务阶段自动选择最优模型（Opus/Sonnet）
2. **最大化并发** - 使用 bingfa 策略并行探索、设计、实施
3. **QA 测试集成** - 使用 gstack 确保设计质量和可测试性

## Workflow

### Phase 1: 需求理解与模型选择

**触发 auto-model-switch**：
```
检测到设计任务，切换到 Opus 4.8 进行深度分析
/config model opus
```

**为什么用 Opus**：
- 深度思考能力强，全面考虑边界情况
- 架构设计更合理，减少后期返工
- 技术选型更准确，避免方向性错误

**执行步骤**：
1. 调用 brainstorming skill 理解需求
2. 一次问一个澄清问题
3. 明确：目的、约束、成功标准

### Phase 2: 并发探索现有代码

**触发 bingfa**：
```
采用并发策略，最大化探索效率
```

**并行探索模式**：
```javascript
// 同时探索多个维度
const results = await parallel([
  agent('探索数据库模式和 Prisma 使用模式', { subagent_type: 'Explore' }),
  agent('探索 API 路由和操作模式', { subagent_type: 'Explore' }),
  agent('探索前端组件和状态管理', { subagent_type: 'Explore' }),
  agent('探索现有集成和第三方服务', { subagent_type: 'Explore' }),
]);
```

**探索维度**：
- 数据库 schema 和模型关系
- API 设计和操作模式
- 前端组件和状态管理
- 现有集成（支付、认证、AI 等）
- 错误处理和日志模式
- 测试覆盖和质量

**目标**：在 2-3 分钟内获得完整的项目全景

### Phase 3: 架构设计与方案提出

**继续使用 Opus 4.8**，基于探索结果：

1. **提出 2-3 个设计方案**
   - 每个方案都有明确的 trade-offs
   - 标注推荐方案和理由
   - 考虑：复杂度、可维护性、性能、成本

2. **设计架构图**
   - 系统组件图
   - 数据流图
   - 部署架构图

3. **关键技术决策**
   - 数据库设计
   - API 设计
   - 缓存策略
   - 错误处理
   - 安全考虑

### Phase 4: 设计文档与评审

**输出设计文档**：
```markdown
# [功能名称] 架构设计文档

## 1. 需求概述
## 2. 设计方案
### 方案 A：[名称]
### 方案 B：[名称]（推荐）
## 3. 技术细节
### 3.1 数据库设计
### 3.2 API 设计
### 3.3 组件设计
## 4. 边界处理
## 5. 性能考虑
## 6. 安全考虑
## 7. 测试策略
## 8. 实施计划
```

**保存位置**：`docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`

### Phase 5: 切换到实施模式

**触发 auto-model-switch**：
```
设计完成，切换到 Sonnet 4.6 进行快速实施
/config model sonnet
```

**为什么用 Sonnet**：
- 速度快，代码生成效率高
- 对于明确的任务，质量与 Opus 相当
- 节省成本，适合批量执行

**触发 bingfa 并发实施**：
```javascript
// 并行实施多个独立模块
const fixes = await parallel(MODULES.map(m => () =>
  agent(`实现 ${m.name}`, { isolation: 'worktree', phase: 'Impl' })
));
```

### Phase 6: QA 测试与质量保证

**触发 gstack /qa**：
```
设计实施完成，启动 QA 测试
```

**QA 测试范围**：
1. **功能测试** - 所有新功能是否按设计工作
2. **集成测试** - 与现有功能是否冲突
3. **边界测试** - 错误处理是否完善
4. **性能测试** - 是否满足性能要求
5. **安全测试** - 是否有安全漏洞

**测试流程**：
1. 自动检测运行中的应用
2. 系统性测试每个功能
3. 发现 bug 立即修复
4. 生成测试报告

### Phase 7: Bug 修复与调试

**如果 QA 发现问题，触发 auto-model-switch**：
```
检测到 bug 排查任务，切换到 Opus 4.8
/config model opus
```

**为什么用 Opus**：
- 逻辑推理能力强，能快速定位问题根因
- 对边界情况敏感，发现隐藏 bug
- 代码审查更全面，提出改进建议

## Integration Pattern

### 与其他 Skill 的协作

```
用户需求
    ↓
[Architect Skill]
    ├─→ [Brainstorming] 需求澄清
    ├─→ [Auto-Model-Switch] 模型选择
    ├─→ [Bingfa] 并发探索
    ├─→ [Architect Design] 架构设计
    ├─→ [Auto-Model-Switch] 切换到 Sonnet
    ├─→ [Bingfa] 并发实施
    ├─→ [Gstack QA] 质量保证
    └─→ [Auto-Model-Switch] 切换到 Opus（如有 bug）
```

### 模型切换时机

| 阶段 | 模型 | 切换命令 |
|------|------|---------|
| 需求分析 | Opus 4.8 | `/config model opus` |
| 架构设计 | Opus 4.8 | 保持 |
| 代码实施 | Sonnet 4.6 | `/config model sonnet` |
| Bug 调试 | Opus 4.8 | `/config model opus` |
| 代码审查 | Opus 4.8 | 保持 |

### 并发策略

**探索阶段**：
- 并行探索 4-5 个维度
- 每个维度一个 Explore agent
- 最大化探索效率

**实施阶段**：
- 并行实施独立模块
- 每个模块使用 worktree 隔离
- 避免冲突

**测试阶段**：
- 串行测试（需要顺序验证）
- 发现问题立即修复
- 修复后重新测试

## Quality Gates

### 设计质量检查清单

- [ ] 需求理解完整
- [ ] 探索充分（至少 4 个维度）
- [ ] 提出 2-3 个方案
- [ ] 明确推荐方案和理由
- [ ] 考虑边界情况
- [ ] 考虑性能和安全性
- [ ] 考虑测试策略
- [ ] 设计文档完整

### 实施质量检查清单

- [ ] 所有模块按设计实施
- [ ] 代码符合项目规范
- [ ] 错误处理完善
- [ ] 日志记录完整
- [ ] 类型安全（TypeScript）
- [ ] 无编译错误
- [ ] QA 测试通过

### QA 质量检查清单

- [ ] 功能测试 100% 通过
- [ ] 集成测试通过
- [ ] 边界测试通过
- [ ] 性能测试达标
- [ ] 安全测试通过
- [ ] 测试报告生成

## Best Practices

### 设计原则

1. **KISS** - Keep It Simple, Stupid
2. **YAGNI** - You Aren't Gonna Need It
3. **DRY** - Don't Repeat Yourself
4. **SOLID** - 单一职责、开闭原则等
5. **关注点分离** - 清晰的模块边界

### 并发原则

1. **最大化并行** - 能并行就并行
2. **独立任务** - 确保任务间无依赖
3. **Worktree 隔离** - 并行写入时使用
4. **资源控制** - 不超过系统限制

### 模型选择原则

1. **设计用脑** - Opus 4.8 深度思考
2. **执行用手** - Sonnet 4.6 快速实施
3. **调试用脑** - Opus 4.8 问题诊断
4. **透明切换** - 明确告知用户

## Example Usage

### 示例 1：新功能设计

**用户**："我需要给系统添加 AI 内容生成功能"

**Architect**：
1. 检测到设计任务，切换到 Opus
2. 调用 brainstorming 理解需求
3. 并发探索现有代码（4 个 agent）
4. 提出 2-3 个设计方案
5. 输出设计文档
6. 切换到 Sonnet 进行实施
7. 并发实施各模块
8. 调用 gstack QA 测试
9. 修复发现的问题

### 示例 2：性能优化

**用户**："系统响应很慢，帮我优化"

**Architect**：
1. 切换到 Opus 进行性能分析
2. 并发探索性能瓶颈（数据库、API、前端）
3. 分析慢查询、热点代码
4. 提出优化方案
5. 实施优化
6. QA 测试验证性能提升

## Notes

- Architect skill 是一个**协调者**，不直接执行具体任务
- 它通过调用其他 skill 来完成工作
- 关键是**流程编排**和**质量保证**
- 始终保持**用户参与**，关键决策需要用户确认

## Completion Status

完成时使用以下状态：
- **DONE** - 设计完成，实施完成，QA 通过
- **DONE_WITH_CONCERNS** - 完成但有遗留问题
- **BLOCKED** - 遇到阻塞，需要用户决策
- **NEEDS_CONTEXT** - 缺少关键信息

## Telemetry

完成后记录：
```bash
~/.claude/skills/gstack/bin/gstack-timeline-log '{"skill":"architect","event":"completed","outcome":"success"}'
```
