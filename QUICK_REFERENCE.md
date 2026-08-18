# 快速参考命令

## 🚀 一键命令

```bash
# 自动设置（推荐首次使用）
bash setup.sh

# 启动开发服务器
bash dev.sh start

# 停止开发服务器
bash dev.sh stop

# 重启开发服务器
bash dev.sh restart

# 查看状态
bash dev.sh status

# 查看日志
bash dev.sh logs
```

## 🔧 常用命令

### 依赖管理

```bash
# 安装所有依赖
cd template/app && npm install && wasp install

# 清理并重新安装
cd template/app && rm -rf node_modules .wasp/out && npm install && wasp install

# 审批 npm 脚本
cd template/app && npm approve-scripts @prisma/client @prisma/engines esbuild prisma protobufjs
```

### 数据库操作

```bash
# 运行数据库迁移
cd template/app && wasp db migrate-dev

# 重置数据库（危险！）
cd template/app && wasp db migrate-dev --force-reset

# 种子数据
cd template/app && wasp db seed

# 连接数据库（使用 psql）
psql -h 192.168.0.105 -p 5433 -U root -d demo
```

### Wasp 命令

```bash
# 检查版本
wasp version

# 清理缓存
cd template/app && wasp clean

# 生成类型
cd template/app && wasp db generate

# 验证项目
cd template/app && wasp validate
```

### Git 命令

```bash
# 查看状态
git status

# 添加更改
git add .

# 提交
git commit -m "描述信息"

# 查看日志
git log --oneline -10

# 创建新分支
git checkout -b feature/新特性名称
```

## 🔍 调试命令

### 检查进程

```bash
# 查看 wasp 进程
ps aux | grep wasp

# 查看 node 进程
ps aux | grep node

# 查看端口占用
netstat -tlnp | grep -E '3000|5432'

# 杀死进程
pkill -f "wasp start"
```

### 查看日志

```bash
# 开发服务器日志
tail -f .dev-server.log

# Wasp 编译日志
cd template/app && wasp start 2>&1 | tee /tmp/wasp.log

# 系统日志
journalctl -u wasp -f  # 如果使用 systemd
```

### 数据库调试

```bash
# 测试连接
psql -h 192.168.0.105 -p 5433 -U root -d demo -c "SELECT 1;"

# 查看表
psql -h 192.168.0.105 -p 5433 -U root -d demo -c "\dt"

# 查看表结构
psql -h 192.168.0.105 -p 5433 -U root -d demo -c "\d 表名"

# 查询数据
psql -h 192.168.0.105 -p 5433 -U root -d demo -c "SELECT * FROM \"User\" LIMIT 5;"
```

## 🛠️ 故障排除

### 权限问题

```bash
# 修复 Git 权限
git config --global --add safe.directory /opt/damoxing/xiangmu/open-saas-interview

# 修复目录权限
sudo chown -R $USER:$USER /opt/damoxing/xiangmu/open-saas-interview
chmod -R 755 /opt/damoxing/xiangmu/open-saas-interview

# 修复执行权限
chmod +x dev.sh setup.sh check-wsl.sh
```

### Wasp CLI 问题

```bash
# 重新安装 Wasp
npm uninstall -g @wasp.sh/wasp-cli
npm install -g @wasp.sh/wasp-cli@0.25.0

# 修复 Linux 平台包
cd /usr/lib/node_modules/@wasp.sh/wasp-cli
npm install @wasp.sh/wasp-cli-linux-x64-glibc@0.25.0
```

### Node.js 问题

```bash
# 清理 npm 缓存
npm cache clean --force

# 重新安装 Node.js (Ubuntu)
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
sudo apt install -y nodejs

# 使用 nvm 管理版本
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.0/install.sh | bash
nvm install 18
nvm use 18
```

### 数据库问题

```bash
# 检查数据库是否可访问
ping 192.168.0.105
nc -zv 192.168.0.105 5433

# 检查防火墙
sudo ufw status
sudo ufw allow 5433/tcp

# 重启 PostgreSQL 容器（如果使用 Docker）
docker-compose restart postgres
docker-compose up -d postgres
```

## 📊 监控命令

### 资源使用

```bash
# 查看 CPU 和内存使用
top
htop

# 查看磁盘使用
df -h
du -sh template/app/node_modules

# 查看网络连接
netstat -an | grep ESTABLISHED
ss -tuln
```

### 应用监控

```bash
# 实时查看日志
tail -f .dev-server.log

# 查看错误
grep -i error .dev-server.log

# 查看最近启动
grep -i "started" .dev-server.log
```

## 🧪 测试命令

### 运行测试

```bash
# 运行所有测试
cd template/app && npm test

# 运行特定测试
cd template/app && npm test -- validation.test.ts

# 运行 E2E 测试
cd template/e2e-tests && npm test

# 运行测试并生成覆盖率报告
cd template/app && npm test -- --coverage
```

### Vitest 命令

```bash
# 运行测试（监听模式）
cd template/app && npx vitest

# 运行测试（单次）
cd template/app && npx vitest run

# 运行特定测试文件
cd template/app && npx vitest validation.test.ts

# 更新快照
cd template/app && npx vitest -u
```

## 📝 环境变量

### 查看当前配置

```bash
# 查看服务器环境变量
cat template/app/.env.server | grep -v "^#" | grep -v "^$"

# 查看数据库 URL
grep DATABASE_URL template/app/.env.server

# 查看 API 密钥（隐藏值）
grep API_KEY template/app/.env.server | sed 's/=.*/=***/'
```

### 编辑配置

```bash
# 编辑服务器环境变量
nano template/app/.env.server

# 或者使用编辑器
code template/app/.env.server
vim template/app/.env.server
```

## 📦 构建和部署

### 构建生产版本

```bash
# 构建应用
cd template/app && wasp build

# 构建 Docker 镜像（如果有 Dockerfile）
docker build -t opensaas-app .

# 运行生产容器
docker run -p 3000:3000 opensaas-app
```

### 部署命令

```bash
# 推送到 GitHub
git push origin main

# 部署到 Vercel（如果配置了）
vercel --prod

# 部署到 AWS（如果配置了）
aws s3 sync .wasp/out/ s3://your-bucket-name/
```

## 🎯 开发工作流

### 日常开发

```bash
# 1. 拉取最新代码
git pull origin main

# 2. 安装新依赖（如果有）
cd template/app && npm install && wasp install

# 3. 启动开发服务器
cd ../.. && bash dev.sh start

# 4. 开发...

# 5. 提交更改
git add .
git commit -m "描述更改"
git push origin feature/你的分支
```

### 新功能开发

```bash
# 1. 创建新分支
git checkout -b feature/新功能名称

# 2. 开发功能
# ... 编写代码 ...

# 3. 测试
cd template/app && npm test

# 4. 提交
git add .
git commit -m "添加新功能"

# 5. 推送并创建 PR
git push origin feature/新功能名称
```

## 📚 文档链接

- [设置配置](./SETUP_CONFIG.md)
- [修复报告](./FIXES.md)
- [项目状态总结](./项目运行状态总结.md)
- [WSL 安装指南](./WSL安装指南.md)
- [GitHub Codespaces 使用指南](./GitHub_Codespaces使用指南.md)

---

**提示**: 使用 `Ctrl+R` 在终端中搜索历史命令
