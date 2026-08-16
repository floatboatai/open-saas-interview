# WSL 安装指南（Windows）

## ⚠️ 重要说明

**WSL 无法安装到 D:/software 或其他自定义路径**

WSL (Windows Subsystem for Linux) 是 Windows 系统功能，必须安装到系统盘（通常是 C: 盘）。这是 Windows 的设计限制，无法更改。

---

## 🚀 方法一：使用 PowerShell 安装（推荐）

### 步骤 1：以管理员身份打开 PowerShell

1. 按 `Win + X`
2. 选择 "Windows PowerShell (管理员)" 或 "终端 (管理员)"
3. 如果弹出 UAC 提示，点击 "是"

### 步骤 2：安装 WSL

在 PowerShell 中运行：
```powershell
wsl --install
```

这会：
- 启用 WSL 功能
- 启用虚拟机平台
- 下载并安装 Linux 内核
- 安装 Ubuntu 发行版（默认）

### 步骤 3：重启电脑

安装完成后，必须重启电脑：
```powershell
Restart-Computer
```

### 步骤 4：设置 Linux 用户

重启后，Ubuntu 会自动启动并要求设置：
- 用户名（建议使用与 Windows 相同的用户名）
- 密码（输入时不会显示，这是正常的）

### 步骤 5：验证安装

打开新的 PowerShell 或 CMD 窗口：
```powershell
wsl --version
```

应该显示 WSL 版本信息。

---

## 🚀 方法二：通过 Windows 设置安装

### Windows 10/11

1. 打开 "设置" → "应用" → "可选功能"
2. 点击 "更多 Windows 功能"
3. 勾选：
   - ☑️ 适用于 Linux 的 Windows 子系统
   - ☑️ 虚拟机平台
4. 点击 "确定"
5. 重启电脑

### 安装 Linux 发行版

重启后：
1. 打开 Microsoft Store
2. 搜索 "Ubuntu"
3. 选择 "Ubuntu 22.04 LTS" 或 "Ubuntu 20.04 LTS"
4. 点击 "获取" 安装
5. 启动 Ubuntu 并设置用户名密码

---

## 🚀 方法三：手动下载安装

如果上述方法不可用：

1. 下载 WSL2 Linux 内核更新包：
   https://aka.ms/wsl2kernel

2. 下载 Ubuntu 发行版：
   https://aka.ms/wslubuntu2204

3. 安装内核更新包
4. 解压 Ubuntu 文件并运行 `ubuntu2204.exe`

---

## 🔧 安装后配置

### 1. 更新系统包

```bash
sudo apt update
sudo apt upgrade -y
```

### 2. 安装 Node.js 18+

```bash
# 使用 NodeSource 仓库
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
sudo apt install -y nodejs

# 验证安装
node --version  # 应该 >= v18.0.0
npm --version   # 应该 >= 8.0.0
```

### 3. 安装 Wasp CLI

```bash
npm install -g @wasp.sh/wasp-cli
wasp version
```

### 4. 配置 Git（可选）

```bash
git config --global user.name "你的名字"
git config --global user.email "your.email@example.com"
```

---

## 📂 访问 Windows 文件

在 WSL 中，Windows 文件位于 `/mnt/` 目录下：

```bash
# 访问 C 盘
cd /mnt/c

# 访问 D 盘
cd /mnt/d

# 访问项目目录
cd /mnt/d/module/备战30K/04-项目经验/open-saas-interview
```

---

## 🎯 运行项目

安装完成后：

```bash
# 1. 进入项目目录
cd /mnt/d/module/备战30K/04-项目经验/open-saas-interview

# 2. 安装依赖
cd template/app
npm install

# 3. 返回项目根目录
cd ../..

# 4. 启动开发环境
bash dev.sh start
```

然后在 Windows 浏览器中访问：http://localhost:3000

---

## ❓ 常见问题

### Q: 安装时提示 "虚拟机平台" 错误
**A:** 需要在 BIOS 中启用虚拟化：
1. 重启电脑，进入 BIOS（通常按 F2/F10/Del）
2. 找到 "Virtualization Technology" 或 "VT-x/AMD-V"
3. 启用该选项
4. 保存并退出

### Q: 安装后 wsl 命令不可用
**A:** 重启电脑后再试

### Q: 无法访问 Windows 文件
**A:** 检查文件权限：
```bash
sudo chown -R $USER:$USER /mnt/d
```

### Q: 网络问题，无法下载包
**A:** 使用国内镜像：
```bash
# 备份源列表
sudo cp /etc/apt/sources.list /etc/apt/sources.list.bak

# 使用阿里云镜像
sudo sed -i 's/archive.ubuntu.com/mirrors.aliyun.com/g' /etc/apt/sources.list
sudo sed -i 's/security.ubuntu.com/mirrors.aliyun.com/g' /etc/apt/sources.list

# 更新
sudo apt update
```

### Q: WSL 占用太多磁盘空间
**A:** 清理不需要的包：
```bash
sudo apt autoremove -y
sudo apt clean
```

---

## 📊 系统要求

- **Windows 版本**：
  - Windows 10 版本 2004 或更高（内部版本 19041 或更高）
  - Windows 11
  
- **硬件要求**：
  - 64 位处理器
  - 4GB 内存（推荐 8GB+）
  - BIOS 中启用虚拟化
  
- **磁盘空间**：
  - WSL 本身：约 1GB
  - Ubuntu：约 3GB
  - 项目依赖：约 2GB
  - **总计：约 6GB（在 C: 盘）**

---

## 🔗 相关链接

- [WSL 官方文档](https://docs.microsoft.com/windows/wsl/)
- [WSL 安装指南](https://docs.microsoft.com/windows/wsl/install)
- [Ubuntu on WSL](https://ubuntu.com/wsl)
- [Wasp 文档](https://wasp.sh/docs)

---

## 💡 提示

1. **使用 VS Code**：安装 "WSL" 扩展，在 WSL 中开发体验更好
2. **定期更新**：`sudo apt update && sudo apt upgrade -y`
3. **备份数据**：WSL 文件系统在 `\\wsl$\` 网络位置可以访问
4. **性能优化**：将项目文件放在 WSL 文件系统中（`~/` 下）性能更好

---

**最后更新**: 2026-08-14
