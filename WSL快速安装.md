# WSL 快速安装指南

## 问题：自动安装失败

如果自动安装 WSL 失败，请按以下步骤手动安装。

---

## 方法一：通过 Windows 设置（推荐）

### 步骤 1：启用 Windows 功能

1. 按 `Win + R`，输入：`optionalfeatures`
2. 按回车，打开"Windows 功能"窗口
3. 找到并勾选：
   - ☑️ **适用于 Linux 的 Windows 子系统**
   - ☑️ **虚拟机平台**
4. 点击"确定"
5. 等待安装完成
6. **重启电脑**

### 步骤 2：设置 Ubuntu

1. 重启后，从开始菜单打开 **Ubuntu**
2. 等待初始化（可能需要几分钟）
3. 设置用户名：输入 `user`（或其他你喜欢的名字）
4. 设置密码：输入 `123456`（或其他密码，输入时不会显示）
5. 再次确认密码

### 步骤 3：验证安装

打开 Git Bash，运行：
```bash
bash check-wsl.sh
```

应该显示：
```
✓ WSL 已安装
✓ WSL 功能已启用
✓ 虚拟机平台已启用
```

---

## 方法二：命令行安装

如果方法一不可用，尝试命令行安装：

### 1. 以管理员身份打开 PowerShell

- 按 `Win + X`
- 选择 "Windows PowerShell (管理员)" 或 "终端 (管理员)"

### 2. 启用 WSL 功能

```powershell
# 启用 WSL
dism.exe /online /enable-feature /featurename:Microsoft-Windows-Subsystem-Linux /all /norestart

# 启用虚拟机平台
dism.exe /online /enable-feature /featurename:VirtualMachinePlatform /all /norestart
```

### 3. 下载并安装 WSL2 内核更新

```powershell
# 下载
Invoke-WebRequest -Uri https://wslstorestorage.blob.core.windows.net/wslblob/wsl_update_x64.msi -OutFile $env:TEMP\wsl_update_x64.msi -UseBasicParsing

# 安装
Start-Process msiexec.exe -ArgumentList "/i $env:TEMP\wsl_update_x64.msi /quiet /norestart" -Wait
```

### 4. 设置 WSL 2 为默认版本

```powershell
wsl --set-default-version 2
```

### 5. 安装 Ubuntu

```powershell
# 从 Microsoft Store 安装（推荐）
start ms-windows-store://pdp/?ProductId=9PDXGNCFSCZV

# 或手动下载安装
Invoke-WebRequest -Uri https://aka.ms/wslubuntu2204 -OutFile $env:TEMP\Ubuntu.appx -UseBasicParsing
Add-AppxPackage $env:TEMP\Ubuntu.appx
```

### 6. 重启电脑

```powershell
Restart-Computer
```

### 7. 设置 Ubuntu

重启后打开 Ubuntu，设置用户名和密码。

---

## 方法三：完全手动安装

如果以上方法都失败：

### 1. 下载必要的文件

- WSL2 内核更新：https://aka.ms/wsl2kernel
- Ubuntu 22.04：https://aka.ms/wslubuntu2204

### 2. 启用 Windows 功能

- 控制面板 → 程序 → 启用或关闭 Windows 功能
- 勾选"适用于 Linux 的 Windows 子系统"
- 勾选"虚拟机平台"
- 确定，等待安装

### 3. 安装下载的文件

- 运行 `wsl_update_x64.msi`
- 解压 Ubuntu appx 文件并运行

### 4. 重启并配置

- 重启电脑
- 打开 Ubuntu，设置用户名密码

---

## 常见问题

### Q: 找不到"适用于 Linux 的 Windows 子系统"选项

**A:** 可能原因：
- Windows 版本太旧（需要 Windows 10 2004+ 或 Windows 11）
- 使用了 Windows Home 单语言版（不支持）
- 组策略禁用了该功能

**解决方案：**
- 更新 Windows 到最新版本
- 检查 Windows 版本：`winver`
- 如果是家庭版，考虑升级到专业版

### Q: 安装后仍然报错 0x8007019e

**A:** 说明 WSL 功能没有完全启用

**解决方案：**
1. 确保已重启电脑
2. 检查 BIOS 中是否启用了虚拟化（VT-x/AMD-V）
3. 重新启用 Windows 功能

### Q: Ubuntu 无法启动

**A:** 尝试重置 Ubuntu

```powershell
# 在 PowerShell 中
Get-AppxPackage *ubuntu* | Remove-AppxPackage
# 然后重新从 Microsoft Store 安装
```

---

## 安装后配置

安装成功后，在 Ubuntu 中运行：

```bash
# 更新系统
sudo apt update && sudo apt upgrade -y

# 安装 Node.js
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
sudo apt install -y nodejs

# 验证
node --version
npm --version

# 安装 Wasp
npm install -g @wasp.sh/wasp-cli
wasp version

# 运行项目
cd /mnt/d/module/备战30K/04-项目经验/open-saas-interview
cd template/app && npm install
cd ../..
bash dev.sh start
```

---

## 需要帮助？

如果所有方法都失败，可能你的 Windows 版本不支持 WSL。替代方案：

1. 使用虚拟机（VirtualBox + Ubuntu）
2. 使用另一台 Linux/Mac 电脑
3. 使用云服务器（阿里云、腾讯云等）

---

**最后更新**: 2026-08-14
