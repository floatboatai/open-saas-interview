# 开发环境配置文档

## 📋 目录

1. [系统要求](#系统要求)
2. [必需命令和工具](#必需命令和工具)
3. [目录权限配置](#目录权限配置)
4. [环境变量配置](#环境变量配置)
5. [数据库配置](#数据库配置)
6. [编译错误修复计划](#编译错误修复计划)
7. [启动命令流程](#启动命令流程)

---

## 系统要求

### 操作系统
- **推荐**: Ubuntu 22.04+ / macOS 12+
- **Windows**: 需要 WSL2（Windows Subsystem for Linux）
- **不支持**: Windows 原生环境

### 硬件要求
- CPU: 2+ 核心
- 内存: 4GB+ (推荐 8GB)
- 磁盘: 10GB+ 可用空间

---

## 必需命令和工具

### 1. Node.js 和 npm

```bash
# 检查版本（需要 Node.js 18+）
node --version  # 应该 >= v18.0.0
npm --version   # 应该 >= 8.0.0

# 安装 Node.js (Ubuntu/Debian)
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
sudo apt install -y nodejs

# 安装 Node.js (macOS with Homebrew)
brew install node@18
```

### 2. Wasp CLI

```bash
# 检查版本（需要 0.25.0）
wasp version

# 安装 Wasp CLI
npm install -g @wasp.sh/wasp-cli@0.25.0

# 如果遇到问题，重新安装
npm uninstall -g @wasp.sh/wasp-cli
npm install -g @wasp.sh/wasp-cli@0.25.0

# Linux x64 平台特定包（如果 wasp 命令报错）
cd /usr/lib/node_modules/@wasp.sh/wasp-cli
npm install @wasp.sh/wasp-cli-linux-x64-glibc@0.25.0
```

### 3. Git

```bash
# 检查版本
git --version

# 安装 (Ubuntu/Debian)
sudo apt install -y git

# 安装 (macOS)
brew install git

# 配置用户信息
git config --global user.email "your-email@example.com"
git config --global user.name "Your Name"
```

### 4. Docker（可选，用于本地数据库）

```bash
# 检查版本
docker --version
docker-compose --version

# 安装 Docker Desktop
# 下载: https://www.docker.com/products/docker-desktop

# 启动 PostgreSQL 容器（如果不使用远程数据库）
docker-compose up -d postgres
```

### 5. 其他工具

```bash
# PostgreSQL 客户端（可选，用于数据库调试）
sudo apt install -y postgresql-client

# 检查数据库连接
psql -h 192.168.0.105 -p 5433 -U root -d demo
```

---

## 目录权限配置

### 当前项目结构

```
/opt/damoxing/xiangmu/open-saas-interview/
├── template/app/           # Wasp 应用主目录
│   ├── .wasp/             # Wasp 生成的文件（自动生成）
│   │   ├── out/           # 编译输出
│   │   └── spec/          # Wasp spec 类型定义
│   ├── node_modules/      # 依赖包
│   ├── src/               # 源代码
│   └── main.wasp.ts       # Wasp 配置入口
├── dev.sh                  # 开发控制脚本
└── docker-compose.yml      # Docker 配置
```

### 权限设置

```bash
# 设置项目目录所有权（如果需要）
sudo chown -R $USER:$USER /opt/damoxing/xiangmu/open-saas-interview

# 设置执行权限
chmod +x dev.sh
chmod +x check-wsl.sh

# 设置目录权限
chmod -R 755 /opt/damoxing/xiangmu/open-saas-interview

# 确保 node_modules 可读
chmod -R 755 template/app/node_modules
chmod -R 755 template/app/.wasp
```

### Git 安全目录配置

```bash
# 如果遇到 "dubious ownership" 错误
git config --global --add safe.directory /opt/damoxing/xiangmu/open-saas-interview

# 或者针对当前仓库
git config --add safe.directory /opt/damoxing/xiangmu/open-saas-interview
```

### npm 脚本审批

```bash
# 进入应用目录
cd template/app

# 审批必要的安装脚本
npm approve-scripts @prisma/client @prisma/engines esbuild prisma protobufjs

# 或者自动审批所有待审批的脚本
npm approve-scripts --allow-scripts-pending
```

---

## 环境变量配置

### 服务器环境变量 (.env.server)

文件位置: `template/app/.env.server`

```bash
# 数据库配置（远程数据库）
DATABASE_URL=postgresql://root:123456@192.168.0.105:5433/demo

# AI API 密钥
ANTHROPIC_API_KEY=your_anthropic_api_key_here
OPENAI_API_KEY=your_openai_api_key_here

# 可选：Stripe 支付配置
STRIPE_KEY=your_stripe_key_here
STRIPE_WEBHOOK_SECRET=your_stripe_webhook_secret_here

# 可选：AWS S3 配置
AWS_S3_REGION=your_aws_region
AWS_S3_FILES_BUCKET=your_bucket_name
AWS_ACCESS_KEY_ID=your_access_key
AWS_SECRET_ACCESS_KEY=your_secret_key
```

### 客户端环境变量 (.env.client)

文件位置: `template/app/.env.client`

```bash
# 通常不需要配置，Wasp 会自动处理
```

---

## 数据库配置

### 远程数据库（已配置）

```bash
# 连接信息
Host: 192.168.0.105
Port: 5433
User: root
Password: 123456
Database: demo

# 测试连接
psql -h 192.168.0.105 -p 5433 -U root -d demo

# 运行数据库迁移
wasp db migrate-dev
```

### 本地数据库（使用 Docker）

```bash
# 启动 PostgreSQL 容器
docker-compose up -d postgres

# 连接信息
Host: localhost
Port: 5432
User: wasp
Password: wasp
Database: opensaas

# 更新 .env.server
DATABASE_URL=postgresql://wasp:wasp@localhost:5432/opensaas

# 运行迁移
wasp db migrate-dev
```

---

## 编译错误修复计划

### 当前错误列表

#### 1. 缺失的 UI 组件（高优先级）

**错误**:
```
Cannot find module '../client/components/ui/badge'
Cannot find module '../client/components/ui/use-toast'
Cannot find module '../client/components/ui/card'
Cannot find module '../client/components/ui/button'
Cannot find module '../client/components/ui/textarea'
```

**修复方案**:
```bash
# 检查现有 UI 组件
ls -la template/app/src/client/components/ui/

# 如果目录不存在，创建并添加缺失的组件
mkdir -p template/app/src/client/components/ui/

# 从 shadcn/ui 或类似库添加组件
# 或者从项目中已有的组件复制
```

**影响文件**:
- `src/ai-content/animation-generator/AnimationGeneratorPage.tsx`
- `src/ai-content/prompt-optimizer/PromptOptimizerPage.tsx`
- `src/ai-content/video-converter/VideoConverterPage.tsx`

#### 2. Anthropic SDK 类型错误（高优先级）

**错误**:
```
Type '{ type: "text"; text: string; }' is not assignable to type 'ContentBlock'
Property 'citations' is missing in type '{ type: "text"; text: string; }'
Property 'text' does not exist on type 'ThinkingBlock'
```

**修复方案**:
```typescript
// 在 operations.ts 文件中，更新类型检查逻辑
// 需要处理 Anthropic SDK 的新类型定义

// 旧代码（错误）
const isTextBlock = (block): block is { type: 'text'; text: string } => {
  return block.type === 'text';
};

// 新代码（修复）
import type { TextBlock, ContentBlock } from '@anthropic-ai/sdk/resources/messages';

const isTextBlock = (block: ContentBlock): block is TextBlock => {
  return block.type === 'text' && 'text' in block;
};
```

**影响文件**:
- `src/ai-content/animation-generator/operations.ts` (行 163-164)
- `src/ai-content/prompt-optimizer/operations.ts` (行 191-192, 241-242)

#### 3. Prisma JSON 类型错误（中优先级）

**错误**:
```
Type 'unknown' is not assignable to type 'NullableJsonNullValueInput | InputJsonValue | undefined'
```

**修复方案**:
```typescript
// 在 shared/utils.ts 中，确保 JSON 数据类型正确
import { Prisma } from '@prisma/client';

// 使用 Prisma.InputJsonValue 类型
const metadata: Prisma.InputJsonValue = {
  // ... 数据
};
```

**影响文件**:
- `src/ai-content/shared/utils.ts` (行 73)

#### 4. Video Converter 类型错误（中优先级）

**错误**:
```
Type 'string' is not assignable to type '"720p" | "1080p"'
Type 'string' is not assignable to type '"mp4" | "webm"'
Property 'animation' is missing in type
```

**修复方案**:
```typescript
// 使用类型断言或字面量类型
const resolution: '720p' | '1080p' = task.resolution as '720p' | '1080p';
const format: 'mp4' | 'webm' = task.videoFormat as 'mp4' | 'webm';

// 或者更新数据库 schema 使用 enum
```

**影响文件**:
- `src/ai-content/video-converter/workers.ts` (行 51, 56, 58)
- `src/ai-content/video-converter/VideoConverterPage.tsx` (行 275)

#### 5. AWS S3 类型错误（低优先级）

**错误**:
```
Type 'string | undefined' is not assignable to type 'string'
```

**修复方案**:
```typescript
// 添加类型守卫或默认值
const s3Config = {
  region: process.env.AWS_S3_REGION || 'us-east-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
  },
};
```

**影响文件**:
- `src/file-upload/s3Utils.ts` (行 15)

---

## 启动命令流程

### 完整启动步骤

```bash
# 1. 进入项目目录
cd /opt/damoxing/xiangmu/open-saas-interview

# 2. 检查依赖
bash dev.sh status

# 3. 安装依赖（如果需要）
cd template/app
npm install

# 4. 审批 npm 脚本
npm approve-scripts @prisma/client @prisma/engines esbuild prisma protobufjs

# 5. 安装 Wasp 依赖
wasp install

# 6. 运行数据库迁移
wasp db migrate-dev

# 7. 启动开发服务器
wasp start

# 或者使用 dev.sh 脚本
cd ../..
bash dev.sh start
```

### 使用 dev.sh 脚本

```bash
# 启动
bash dev.sh start

# 停止
bash dev.sh stop

# 重启
bash dev.sh restart

# 查看状态
bash dev.sh status

# 查看日志
bash dev.sh logs

# 帮助
bash dev.sh help
```

### 验证启动成功

```bash
# 检查进程
ps aux | grep wasp

# 检查端口
netstat -tlnp | grep -E '3000|5432'

# 访问应用
# 浏览器打开: http://localhost:3000

# 查看日志
tail -f .dev-server.log
```

---

## 故障排除

### 问题 1: Wasp CLI 无法找到平台包

```bash
# 错误: Cannot find package '@wasp.sh/wasp-cli-linux-x64-glibc'
cd /usr/lib/node_modules/@wasp.sh/wasp-cli
npm install @wasp.sh/wasp-cli-linux-x64-glibc@0.25.0
```

### 问题 2: npm 脚本未审批

```bash
# 错误: packages have install scripts not yet covered by allowScripts
cd template/app
npm approve-scripts --allow-scripts-pending
```

### 问题 3: 数据库连接失败

```bash
# 检查数据库是否可访问
ping 192.168.0.105
nc -zv 192.168.0.105 5433

# 检查防火墙
sudo ufw status

# 测试连接
psql -h 192.168.0.105 -p 5433 -U root -d demo
```

### 问题 4: Git dubious ownership

```bash
# 添加安全目录
git config --global --add safe.directory /opt/damoxing/xiangmu/open-saas-interview
```

### 问题 5: TypeScript 编译错误

```bash
# 清理并重新安装
cd template/app
rm -rf node_modules .wasp/out
npm install
wasp install
wasp db migrate-dev
```

---

## 下一步行动

### 立即可做

1. ✅ 初始化 Git 仓库（已完成）
2. ⏳ 修复 UI 组件缺失问题
3. ⏳ 修复 Anthropic SDK 类型错误
4. ⏳ 修复 Prisma JSON 类型错误
5. ⏳ 运行 `wasp db migrate-dev`

### 修复后

1. ⏳ 启动 `wasp start` 确认环境
2. ⏳ 修复 6 个高严重度安全问题
3. ⏳ 运行 E2E 测试

---

## 快速参考命令

```bash
# 一键启动（如果所有依赖已安装）
cd /opt/damoxing/xiangmu/open-saas-interview && bash dev.sh start

# 检查状态
bash dev.sh status

# 查看日志
tail -f .dev-server.log

# 停止服务
bash dev.sh stop

# 数据库迁移
cd template/app && wasp db migrate-dev

# 重新安装依赖
cd template/app && rm -rf node_modules .wasp/out && npm install && wasp install
```

---

**文档生成时间**: 2026-08-15  
**Wasp 版本**: 0.25.0  
**Node.js 版本**: 18+  
**状态**: 需要修复编译错误后启动
