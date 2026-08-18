#!/bin/bash

# GitHub 推送脚本（带重试和代理支持）

echo "=========================================="
echo "GitHub 推送脚本"
echo "=========================================="
echo ""

# 检查网络
echo "1. 检查 GitHub 连接..."
if curl -s --connect-timeout 5 https://github.com > /dev/null 2>&1; then
    echo "   ✓ GitHub 可以访问"
else
    echo "   ✗ GitHub 无法访问"
    echo ""
    echo "解决方案："
    echo "  1. 检查网络连接"
    echo "  2. 使用 VPN 或代理"
    echo "  3. 手动推送："
    echo "     git push origin lxb_feature/ai-content-platform"
    echo ""

    # 询问是否配置代理
    read -p "是否配置代理？(y/n) " -n 1 -r
    echo
    if [[ $REPLY =~ ^[Yy]$ ]]; then
        read -p "输入代理地址（如 http://127.0.0.1:7890）: " proxy_url
        git config --global http.proxy "$proxy_url"
        git config --global https.proxy "$proxy_url"
        echo "✓ 代理已配置"
    else
        echo ""
        echo "请手动推送代码，然后按照 GitHub_Codespaces使用指南.md 操作"
        exit 1
    fi
fi

echo ""
echo "2. 推送到 GitHub..."
git push origin lxb_feature/ai-content-platform

if [ $? -eq 0 ]; then
    echo ""
    echo "✓ 推送成功！"
    echo ""
    echo "下一步："
    echo "  1. 访问 https://github.com/floatboatai/open-saas-interview"
    echo "  2. 点击 Code → Codespaces"
    echo "  3. 创建 Codespace"
    echo ""

    # 取消代理（如果设置了）
    git config --global --unset http.proxy 2>/dev/null
    git config --global --unset https.proxy 2>/dev/null
else
    echo ""
    echo "✗ 推送失败"
    echo ""
    echo "可能的原因："
    echo "  1. 需要输入 GitHub 认证信息"
    echo "  2. 网络连接问题"
    echo "  3. 远程仓库权限问题"
    echo ""
    echo "请手动推送："
    echo "  git push origin lxb_feature/ai-content-platform"
fi
