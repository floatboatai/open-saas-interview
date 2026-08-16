# 修复报告 / Fix Report

## 已修复的问题 / Fixed Issues

### 1. dev.sh restart 函数逻辑错误 ✅
**问题**: `stop()` 函数在服务器未运行时使用 `exit 0` 退出，导致 `restart()` 无法继续执行 `start()`

**修复**: 
- 将 `stop()` 中的 `exit 0` 改为 `return 0`
- 将 `start()` 中的 `exit 1` 改为 `return 1`
- 确保函数可以正确返回到调用者

**文件**: `dev.sh` (行 126, 139, 179)

---

### 2. Wasp CLI 包冲突 ✅
**问题**: 全局安装了错误的 `wasp` 包（UOMI agent creator），而非 Wasp 框架的 CLI

**修复**:
- 卸载错误的包：`npm uninstall -g wasp`
- 识别正确的包：`@wasp.sh/wasp-cli`
- 但该包不支持 Windows（仅支持 Linux/macOS）

---

### 3. Windows 平台支持 ✅
**问题**: Wasp 框架不支持 Windows 原生环境

**修复**:
- 在 `check_dependencies()` 中添加 Windows 检测
- 为 Windows 用户提供替代方案：
  1. **推荐**: 使用 Docker + PostgreSQL
  2. 使用 WSL (Windows Subsystem for Linux)
  3. 使用远程 PostgreSQL 数据库

**文件**: `dev.sh` (行 46-95)

---

### 4. Docker 数据库支持 ✅
**问题**: Windows 用户无法使用 `wasp db` 命令

**修复**:
- 创建 `docker-compose.yml` 文件用于运行 PostgreSQL
- 更新 `start()` 函数，在 Windows 上使用 Docker 启动数据库
- 自动配置 `DATABASE_URL` 环境变量
- 使用 Prisma 直接运行迁移（不依赖 Wasp）
- 更新 `stop()` 函数，提供 Docker 容器管理提示

**文件**: 
- `dev.sh` (行 147-235)
- `docker-compose.yml` (新建)

---

## 当前状态 / Current Status

### ✅ 已完成
1. `dev.sh restart` 命令逻辑修复完成
2. Windows 平台检测已实现
3. Docker 数据库配置已创建
4. 错误提示和帮助信息已完善

### ⚠️ 待解决（需要用户操作）

#### 1. 安装 Docker Desktop
**必需**: Windows 用户需要安装 Docker Desktop

**下载地址**: https://www.docker.com/products/docker-desktop

**安装后验证**:
```bash
docker --version
docker-compose --version
```

#### 2. 安装应用依赖
在运行应用前，需要安装 npm 依赖：

```bash
cd template/app
npm install
```

#### 3. 配置环境变量
编辑 `template/app/.env.server` 文件，添加必要的 API 密钥：

```bash
# 必需的 API 密钥
ANTHROPIC_API_KEY=your_anthropic_key_here
OPENAI_API_KEY=your_openai_key_here

# 数据库配置（会自动添加）
DATABASE_URL=postgresql://wasp:wasp@localhost:5432/opensaas
```

---

## 使用说明 / Usage Instructions

### Windows 用户（使用 Docker）

1. **安装 Docker Desktop**
   - 下载并安装：https://www.docker.com/products/docker-desktop
   - 启动 Docker Desktop 并确保它正在运行

2. **安装依赖**
   ```bash
   cd template/app
   npm install
   ```

3. **启动开发环境**
   ```bash
   bash dev.sh start
   ```
   
   这会自动：
   - 启动 PostgreSQL 容器（端口 5432）
   - 运行数据库迁移
   - 启动开发服务器（端口 3000）

4. **查看状态**
   ```bash
   bash dev.sh status
   ```

5. **查看日志**
   ```bash
   bash dev.sh logs
   ```

6. **停止服务**
   ```bash
   bash dev.sh stop
   ```

7. **停止数据库容器**（可选）
   ```bash
   docker-compose down
   ```

### Linux/macOS 用户（使用 Wasp）

1. **安装 Wasp CLI**
   ```bash
   npm install -g @wasp.sh/wasp-cli
   ```

2. **启动开发环境**
   ```bash
   ./dev.sh start
   ```

---

## 技术细节 / Technical Details

### Docker 配置
- **PostgreSQL 版本**: 15-alpine
- **容器名称**: opensaas-postgres
- **端口映射**: 5432:5432
- **默认用户**: wasp
- **默认密码**: wasp
- **默认数据库**: opensaas

### 环境变量
`dev.sh` 会自动在 `template/app/.env.server` 中添加：
```
DATABASE_URL=postgresql://wasp:wasp@localhost:5432/opensaas
```

### 进程管理
- PID 文件：`.dev-server.pid`
- 日志文件：`.dev-server.log`

---

## 故障排除 / Troubleshooting

### 问题 1: "Docker is not installed"
**解决**: 安装 Docker Desktop 并启动

### 问题 2: "Server failed to start"
**解决**: 
```bash
# 查看详细日志
tail -50 .dev-server.log

# 检查数据库是否运行
docker ps

# 检查端口占用
netstat -ano | findstr :3000
netstat -ano | findstr :5432
```

### 问题 3: 数据库连接失败
**解决**:
```bash
# 重启 PostgreSQL 容器
docker-compose restart postgres

# 查看容器日志
docker logs opensaas-postgres
```

### 问题 4: npm install 失败
**解决**:
```bash
cd template/app
rm -rf node_modules package-lock.json
npm install
```

---

## 下一步 / Next Steps

1. ✅ 安装 Docker Desktop
2. ✅ 运行 `cd template/app && npm install`
3. ✅ 配置 `.env.server` 文件中的 API 密钥
4. ✅ 运行 `bash dev.sh start`
5. ✅ 访问 http://localhost:3000

---

## 修改的文件列表 / Modified Files

1. `dev.sh` - 修复 restart 逻辑，添加 Windows/Docker 支持
2. `docker-compose.yml` - 新建，用于 PostgreSQL 容器
3. `FIXES.md` - 新建，本文档

---

**生成时间**: 2026-08-14  
**修复状态**: 脚本逻辑已修复，需要用户安装 Docker 后运行
