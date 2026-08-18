#!/bin/bash

# ============================================================================
# OpenSaaS 一键启停脚本
# 用法: ./manage.sh [start|stop|restart|status|logs|db]
# ============================================================================

set -e

# 颜色定义
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# 项目路径
PROJECT_ROOT="/opt/damoxing/xiangmu/open-saas-interview"
APP_DIR="$PROJECT_ROOT/template/app"
LOG_FILE="/tmp/opensaas-app.log"
PID_FILE="/tmp/opensaas.pid"

# ============================================================================
# 辅助函数
# ============================================================================

print_success() {
  echo -e "${GREEN}✓${NC} $1"
}

print_error() {
  echo -e "${RED}✗${NC} $1"
}

print_info() {
  echo -e "${BLUE}ℹ${NC} $1"
}

print_warning() {
  echo -e "${YELLOW}⚠${NC} $1"
}

# ============================================================================
# 检查进程是否运行
# ============================================================================

is_running() {
  if [ -f "$PID_FILE" ]; then
    PID=$(cat "$PID_FILE")
    if ps -p "$PID" > /dev/null 2>&1; then
      return 0
    fi
  fi
  # 也检查 wasp 进程
  if pgrep -f "wasp start" > /dev/null 2>&1; then
    return 0
  fi
  return 1
}

# ============================================================================
# 启动应用
# ============================================================================

start() {
  echo ""
  echo "=========================================="
  echo "  启动 OpenSaaS 应用"
  echo "=========================================="
  echo ""

  if is_running; then
    print_warning "应用已经在运行中"
    status
    return 0
  fi

  # 检查数据库
  print_info "检查 PostgreSQL 数据库..."
  if ! docker ps | grep -q opensaas-postgres; then
    print_warning "PostgreSQL 未运行，正在启动..."
    cd "$PROJECT_ROOT"
    if [ -f "docker-compose.yml" ]; then
      docker-compose up -d postgres 2>/dev/null || docker compose up -d postgres 2>/dev/null || true
    fi
    sleep 3
  fi

  if docker ps | grep -q opensaas-postgres; then
    print_success "PostgreSQL 正在运行"
  else
    print_error "PostgreSQL 启动失败"
    return 1
  fi

  # 启动应用
  print_info "启动 Wasp 应用..."
  cd "$APP_DIR"

  # 清理旧的日志
  > "$LOG_FILE"

  # 后台启动
  nohup wasp start > "$LOG_FILE" 2>&1 &
  PID=$!
  echo $PID > "$PID_FILE"

  print_success "Wasp 启动中 (PID: $PID)"
  print_info "日志文件: $LOG_FILE"

  # 等待应用启动
  print_info "等待应用启动..."
  sleep 10

  # 检查是否成功启动
  if is_running; then
    print_success "应用已成功启动！"
    echo ""
    echo "=========================================="
    echo "  访问地址"
    echo "=========================================="
    echo "  客户端: http://localhost:3000/"
    echo "  服务器: http://localhost:3001/"
    echo "  网络:   http://192.168.0.105:3000/"
    echo "=========================================="
    echo ""
  else
    print_error "应用启动失败"
    print_info "查看日志: ./manage.sh logs"
    return 1
  fi
}

# ============================================================================
# 停止应用
# ============================================================================

stop() {
  echo ""
  echo "=========================================="
  echo "  停止 OpenSaaS 应用"
  echo "=========================================="
  echo ""

  if ! is_running; then
    print_warning "应用未在运行"
    return 0
  fi

  print_info "停止 Wasp 进程..."

  # 停止所有 wasp 相关进程
  pkill -9 -f "wasp" 2>/dev/null || true
  pkill -9 -f "node.*server" 2>/dev/null || true
  pkill -9 -f "vite" 2>/dev/null || true

  # 删除 PID 文件
  rm -f "$PID_FILE"

  sleep 2

  if ! is_running; then
    print_success "应用已停止"
  else
    print_error "部分进程可能仍在运行"
    ps aux | grep -E "wasp|node.*server|vite" | grep -v grep
    return 1
  fi
}

# ============================================================================
# 重启应用
# ============================================================================

restart() {
  echo ""
  echo "=========================================="
  echo "  重启 OpenSaaS 应用"
  echo "=========================================="
  echo ""

  stop
  sleep 2
  start
}

# ============================================================================
# 查看状态
# ============================================================================

status() {
  echo ""
  echo "=========================================="
  echo "  OpenSaaS 应用状态"
  echo "=========================================="
  echo ""

  # 检查应用状态
  if is_running; then
    print_success "应用正在运行"
    if [ -f "$PID_FILE" ]; then
      PID=$(cat "$PID_FILE")
      print_info "主进程 PID: $PID"
    fi

    # 显示所有相关进程
    print_info "相关进程:"
    ps aux | grep -E "wasp|node.*server|vite" | grep -v grep | awk '{print "  - PID:", $2, "CMD:", $11, $12}' | head -10
  else
    print_error "应用未运行"
  fi

  echo ""

  # 检查数据库状态
  print_info "数据库状态:"
  if docker ps | grep -q opensaas-postgres; then
    print_success "PostgreSQL 正在运行"
  else
    print_error "PostgreSQL 未运行"
  fi

  echo ""

  # 检查端口
  print_info "端口占用:"
  for PORT in 3000 3001 5432; do
    if netstat -tlnp 2>/dev/null | grep -q ":$PORT "; then
      print_success "端口 $PORT 已占用"
    else
      print_warning "端口 $PORT 未占用"
    fi
  done

  echo ""
  echo "=========================================="
}

# ============================================================================
# 查看日志
# ============================================================================

logs() {
  if [ ! -f "$LOG_FILE" ]; then
    print_error "日志文件不存在: $LOG_FILE"
    return 1
  fi

  echo ""
  echo "=========================================="
  echo "  应用日志 (最后 50 行)"
  echo "=========================================="
  echo ""

  tail -50 "$LOG_FILE"

  echo ""
  echo "=========================================="
  echo "  实时日志 (Ctrl+C 退出)"
  echo "=========================================="
  echo ""

  tail -f "$LOG_FILE"
}

# ============================================================================
# 数据库管理
# ============================================================================

db() {
  echo ""
  echo "=========================================="
  echo "  数据库管理"
  echo "=========================================="
  echo ""

  case "${2:-status}" in
    start)
      print_info "启动 PostgreSQL..."
      cd "$PROJECT_ROOT"
      if [ -f "docker-compose.yml" ]; then
        docker-compose up -d postgres 2>/dev/null || docker compose up -d postgres 2>/dev/null || true
      else
        print_error "未找到 docker-compose.yml"
        return 1
      fi
      sleep 3
      if docker ps | grep -q opensaas-postgres; then
        print_success "PostgreSQL 已启动"
      else
        print_error "PostgreSQL 启动失败"
        return 1
      fi
      ;;

    stop)
      print_info "停止 PostgreSQL..."
      docker stop opensaas-postgres 2>/dev/null || true
      docker rm opensaas-postgres 2>/dev/null || true
      print_success "PostgreSQL 已停止"
      ;;

    restart)
      print_info "重启 PostgreSQL..."
      docker restart opensaas-postgres 2>/dev/null || true
      sleep 3
      print_success "PostgreSQL 已重启"
      ;;

    status)
      if docker ps | grep -q opensaas-postgres; then
        print_success "PostgreSQL 正在运行"
        docker ps | grep opensaas-postgres | awk '{print "  容器ID:", $1, "状态:", $3, "端口:", $NF}'
      else
        print_error "PostgreSQL 未运行"
      fi
      ;;

    migrate)
      print_info "运行数据库迁移..."
      cd "$APP_DIR"
      wasp db migrate-dev
      print_success "迁移完成"
      ;;

    *)
      print_error "未知命令: db $2"
      echo "用法: ./manage.sh db [start|stop|restart|status|migrate]"
      return 1
      ;;
  esac

  echo ""
}

# ============================================================================
# 显示帮助
# ============================================================================

help() {
  echo ""
  echo "=========================================="
  echo "  OpenSaaS 管理脚本"
  echo "=========================================="
  echo ""
  echo "用法: ./manage.sh [命令]"
  echo ""
  echo "命令:"
  echo "  start     启动应用"
  echo "  stop      停止应用"
  echo "  restart   重启应用"
  echo "  status    查看状态"
  echo "  logs      查看日志"
  echo "  db        数据库管理"
  echo "  help      显示此帮助"
  echo ""
  echo "数据库管理:"
  echo "  ./manage.sh db start     启动数据库"
  echo "  ./manage.sh db stop      停止数据库"
  echo "  ./manage.sh db restart   重启数据库"
  echo "  ./manage.sh db status    查看数据库状态"
  echo "  ./manage.sh db migrate   运行数据库迁移"
  echo ""
  echo "示例:"
  echo "  ./manage.sh start        启动应用"
  echo "  ./manage.sh status       查看状态"
  echo "  ./manage.sh logs         查看日志"
  echo "  ./manage.sh stop         停止应用"
  echo ""
  echo "=========================================="
  echo ""
}

# ============================================================================
# 主入口
# ============================================================================

case "${1:-help}" in
  start)
    start
    ;;
  stop)
    stop
    ;;
  restart)
    restart
    ;;
  status)
    status
    ;;
  logs)
    logs
    ;;
  db)
    db "$@"
    ;;
  help|-h|--help)
    help
    ;;
  *)
    print_error "未知命令: $1"
    help
    exit 1
    ;;
esac
