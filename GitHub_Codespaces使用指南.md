# GitHub Codespaces 使用指南

## 📋 前提条件

代码已经提交到本地 Git：
```bash
git commit -m "fix: dev.sh restart逻辑修复，添加Windows/WSL支持和文档"
```

---

## 🚀 步骤 1：推送代码到 GitHub

### 方法 A：使用 Git Bash（推荐）

打开 Git Bash，运行：
```bash
cd /d/module/备战30K/04-项目经验/open-saas-interview
git push origin lxb_feature/ai-content-platform
```

如果提示输入用户名和密码：
- **用户名**：你的 GitHub 用户名
- **密码**：使用 Personal Access Token（不是 GitHub 密码）

#### 创建 Personal Access Token：

1. 访问：https://github.com/settings/tokens
2. 点击 "Generate new token (classic)"
3. 勾选 `repo` 权限
4. 点击 "Generate token"
5. **复制 token**（只显示一次！）
6. 用 token 作为密码

### 方法 B：使用 GitHub Desktop

1. 下载 GitHub Desktop：https://desktop.github.com/
2. 登录你的 GitHub 账号
3. 添加本地仓库
4. 点击 "Push origin"

### 方法 C：使用 VS Code

1. 在 VS Code 中打开项目
2. 点击左侧 "Source Control" 图标
3. 点击 "..." → "Push"

---

## 🚀 步骤 2：创建 Codespace

### 1. 打开 GitHub 仓库

访问：https://github.com/floatboatai/open-saas-interview

### 2. 创建 Codespace

方法 A：从主分支创建
1. 点击绿色的 "Code" 按钮
2. 选择 "Codespaces" 标签
3. 点击 "Create codespace on lxb_feature/ai-content-platform"

方法 B：从分支页面创建
1. 点击 "Code" 下拉菜单
2. 选择 "Codespaces" → "Create codespace on lxb_feature/ai-content-platform"

### 3. 等待环境初始化

- Codespace 会创建一个新的开发环境
- 大约需要 2-3 分钟
- 会自动安装依赖和扩展

---

## 🚀 步骤 3：在 Codespace 中运行项目

### 1. 打开终端

Codespace 打开后，按 `Ctrl + \`` 打开终端（或点击菜单 Terminal → New Terminal）

### 2. 安装依赖

```bash
# 进入应用目录
cd template/app

# 安装 npm 依赖
npm install

# 等待安装完成（可能需要 2-3 分钟）
```

### 3. 安装 Wasp CLI

```bash
# 安装 Wasp
npm install -g @wasp.sh/wasp-cli

# 验证安装
wasp version
```

### 4. 配置数据库

数据库已经配置好，指向远程 PostgreSQL：
```
DATABASE_URL=postgresql://root:123456@192.168.0.105:5433/demo
```

**注意**：确保 192.168.0.105 可以从 GitHub Codespaces 访问。如果数据库在本地网络，可能需要：
- 使用公网可访问的数据库
- 或使用 ngrok 等工具暴露数据库

### 5. 运行数据库迁移

```bash
# 在 template/app 目录下
npx prisma db push --accept-data-loss
```

### 6. 启动开发服务器

```bash
# 返回项目根目录
cd ../..

# 启动开发服务器
bash dev.sh start
```

### 7. 访问应用

Codespace 会自动转发端口，你应该能看到一个弹窗：
- 点击 "Open in Browser" 或 "Open Preview"
- 或者访问：http://localhost:3000

如果看不到弹窗，手动打开：
```bash
# 查看转发的端口
cat .dev-server.log
```

---

## 💾 步骤 4：保存和同步代码

### 在 Codespace 中编辑代码

1. 直接在 Codespace 中编辑文件
2. 使用 Source Control 面板提交更改：
   - 点击左侧 Source Control 图标
   - 输入提交信息
   - 点击 "Commit"
   - 点击 "..." → "Push"

### 同步到本地

在本地 Git Bash 中：
```bash
git pull origin lxb_feature/ai-content-platform
```

---

## ⚙️ 配置优化

### 创建 .devcontainer.json（可选）

在项目根目录创建 `.devcontainer/devcontainer.json`：

```json
{
  "name": "AI Content Platform",
  "image": "mcr.microsoft.com/devcontainers/javascript-node:18",
  "features": {
    "ghcr.io/devcontainers/features/node:1": {
      "version": "18"
    }
  },
  "postCreateCommand": "cd template/app && npm install && npm install -g @wasp.sh/wasp-cli",
  "forwardPorts": [3000],
  "portsAttributes": {
    "3000": {
      "label": "Application",
      "onAutoForward": "notify"
    }
  },
  "customizations": {
    "vscode": {
      "extensions": [
        "dbaeumer.vscode-eslint",
        "esbenp.prettier-vscode",
        "bradlc.vscode-tailwindcss"
      ]
    }
  }
}
```

这样每次创建 Codespace 时会自动安装依赖。

---

## 💰 费用说明

GitHub Codespaces 免费额度：
- **每月 120 小时**（2核机器）
- **每月 15GB 存储**

超出后按使用量计费：
- 2核机器：$0.18/小时
- 存储：$0.11/GB/月

**建议**：
- 用完及时停止 Codespace
- 删除不用的 Codespace
- 在 https://github.com/settings/billing 查看使用情况

---

## 🛑 停止和删除 Codespace

### 停止 Codespace

1. 访问：https://github.com/codespaces
2. 找到你的 Codespace
3. 点击 "..." → "Stop codespace"

### 删除 Codespace

1. 访问：https://github.com/codespaces
2. 找到你的 Codespace
3. 点击 "..." → "Delete codespace"

**注意**：删除后代码不会丢失（已推送到 GitHub），但本地修改如果未提交会丢失。

---

## ❓ 常见问题

### Q: 数据库连接失败

**A**: 192.168.0.105 是内网地址，Codespaces 无法直接访问。

**解决方案**：
1. 使用公网数据库（阿里云、腾讯云等）
2. 使用 ngrok 暴露本地数据库：
   ```bash
   ngrok tcp 5433
   ```
3. 使用 Codespaces 内置的 PostgreSQL

### Q: npm install 很慢

**A**: 使用淘宝镜像：
```bash
npm config set registry https://registry.npmmirror.com
npm install
```

### Q: 端口无法访问

**A**: 
1. 检查端口是否转发：点击左侧 "Ports" 标签
2. 手动转发端口：点击 "+" 添加 3000 端口
3. 检查应用是否启动：`cat .dev-server.log`

### Q: Codespace 启动失败

**A**:
1. 删除 Codespace 重新创建
2. 检查仓库是否有 `.devcontainer.json` 配置错误
3. 查看 Codespace 日志

---

## 🎯 快速开始命令

复制粘贴这些命令快速开始：

```bash
# 1. 安装依赖
cd template/app && npm install

# 2. 安装 Wasp
npm install -g @wasp.sh/wasp-cli

# 3. 数据库迁移
npx prisma db push --accept-data-loss

# 4. 启动服务器
cd ../..
bash dev.sh start

# 5. 查看日志
tail -f .dev-server.log
```

---

## 📞 需要帮助？

- GitHub Codespaces 文档：https://docs.github.com/codespaces
- Wasp 文档：https://wasp.sh/docs
- 项目问题：查看 `项目运行状态总结.md`

---

**最后更新**: 2026-08-14
