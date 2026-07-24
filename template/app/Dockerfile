FROM node:24-bookworm

# 注入宿主机代理，确保 npm 等工具能顺利拉取包
ENV HTTP_PROXY="http://host.docker.internal:7897"
ENV HTTPS_PROXY="http://host.docker.internal:7897"

# 使用 Wasp 官方最新的 npm 方式进行全局安装
RUN npm install -g @wasp.sh/wasp-cli

# 把 Wasp 注入环境变量
ENV PATH="/root/.local/bin:${PATH}"

# 设置工作目录
WORKDIR /app