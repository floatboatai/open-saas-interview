#!/bin/bash

# WSL 安装状态检查脚本

echo "=========================================="
echo "WSL 安装状态检查"
echo "=========================================="
echo ""

# 检查 WSL 命令是否可用
echo "1. 检查 WSL 命令..."
if powershell.exe -Command "wsl --version" &> /dev/null; then
    echo "   ✓ WSL 已安装"
    powershell.exe -Command "wsl --version" 2>&1 | head -3
else
    echo "   ✗ WSL 未安装或需要重启"
fi

echo ""
echo "2. 检查 Windows 功能..."

# 检查 WSL 功能
WSL_STATE=$(powershell.exe -Command "(Get-WindowsOptionalFeature -Online -FeatureName Microsoft-Windows-Subsystem-Linux).State" 2>/dev/null)
if [ "$WSL_STATE" = "Enabled" ]; then
    echo "   ✓ WSL 功能已启用"
else
    echo "   ✗ WSL 功能未启用: $WSL_STATE"
fi

# 检查虚拟机平台
VM_STATE=$(powershell.exe -Command "(Get-WindowsOptionalFeature -Online -FeatureName VirtualMachinePlatform).State" 2>/dev/null)
if [ "$VM_STATE" = "Enabled" ]; then
    echo "   ✓ 虚拟机平台已启用"
else
    echo "   ✗ 虚拟机平台未启用: $VM_STATE"
fi

echo ""
echo "3. 检查已安装的 Linux 发行版..."
if powershell.exe -Command "wsl --list --verbose" &> /dev/null; then
    powershell.exe -Command "wsl --list --verbose" 2>&1
else
    echo "   暂无已安装的发行版"
fi

echo ""
echo "=========================================="
echo "下一步操作："
echo "=========================================="
echo ""
echo "如果 WSL 刚安装完成："
echo "  1. 重启电脑"
echo "  2. 重启后打开 Ubuntu，设置用户名和密码"
echo "  3. 运行此脚本检查状态"
echo ""
echo "如果已安装并重启："
echo "  1. 在 Ubuntu 中安装 Node.js："
echo "     curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -"
echo "     sudo apt install -y nodejs"
echo ""
echo "  2. 安装 Wasp CLI："
echo "     npm install -g @wasp.sh/wasp-cli"
echo ""
echo "  3. 运行项目："
echo "     cd /mnt/d/module/备战30K/04-项目经验/open-saas-interview"
echo "     bash dev.sh start"
echo ""
