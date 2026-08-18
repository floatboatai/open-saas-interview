#!/bin/bash

# ============================================================================
# AI Content Platform - Development Control Script
# One-command start/stop/restart for the entire development environment
# ============================================================================

set -e  # Exit on error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Configuration
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$SCRIPT_DIR/template/app"
PID_FILE="$SCRIPT_DIR/.dev-server.pid"
LOG_FILE="$SCRIPT_DIR/.dev-server.log"

# ============================================================================
# Helper Functions
# ============================================================================

print_header() {
  echo -e "${BLUE}╔════════════════════════════════════════════════════════════╗${NC}"
  echo -e "${BLUE}║     AI Content Platform - Development Control Script      ║${NC}"
  echo -e "${BLUE}╚════════════════════════════════════════════════════════════╝${NC}"
  echo ""
}

print_success() {
  echo -e "${GREEN}✓${NC} $1"
}

print_error() {
  echo -e "${RED}✗${NC} $1"
}

print_info() {
  echo -e "${YELLOW}ℹ${NC} $1"
}

check_dependencies() {
  print_info "Checking dependencies..."

  # Check Node.js
  if ! command -v node &> /dev/null; then
    print_error "Node.js is not installed. Please install Node.js 18+ first."
    exit 1
  fi

  # Check npm
  if ! command -v npm &> /dev/null; then
    print_error "npm is not installed."
    exit 1
  fi

  # Check if DATABASE_URL is set (remote database)
  if grep -q "^DATABASE_URL=" "$APP_DIR/.env.server" 2>/dev/null; then
    print_success "Remote database configured"
    USE_REMOTE_DB=true
  fi

  # Check if running on Windows
  if [[ "$OSTYPE" == "msys" || "$OSTYPE" == "win32" ]]; then
    IS_WINDOWS=true
    print_info "Windows detected"

    # Check if WSL is available
    if command -v wsl &> /dev/null; then
      print_success "WSL is available - will use WSL to run Wasp"
      USE_WSL=true
    else
      print_error "WSL (Windows Subsystem for Linux) is not installed."
      echo ""
      echo "Wasp does not support Windows natively. You need WSL to run this project."
      echo ""
      echo "Please install WSL:"
      echo "  1. Open PowerShell as Administrator"
      echo "  2. Run: wsl --install"
      echo "  3. Restart your computer"
      echo "  4. Run this script from WSL terminal (Ubuntu)"
      echo ""
      echo "Alternative: Use VS Code with WSL extension"
      echo "  1. Install WSL extension in VS Code"
      echo "  2. Open this project in WSL"
      echo "  3. Run: ./dev.sh start"
      echo ""
      exit 1
    fi
  else
    # Check wasp on Linux/Mac
    if ! command -v wasp &> /dev/null; then
      print_error "Wasp CLI is not installed. Install with: npm install -g @wasp.sh/wasp-cli"
      exit 1
    fi

    # Verify it's the correct wasp
    if ! wasp version &> /dev/null; then
      print_error "Wrong 'wasp' package installed. Uninstall it and install @wasp.sh/wasp-cli"
      exit 1
    fi
  fi

  print_success "All dependencies are installed"
}

check_env_file() {
  if [ ! -f "$APP_DIR/.env.server" ]; then
    print_info "Creating .env.server from template..."
    cp "$APP_DIR/.env.server.example" "$APP_DIR/.env.server"
    print_success ".env.server created"
    print_info "Please edit $APP_DIR/.env.server and add your API keys:"
    echo "  - ANTHROPIC_API_KEY (required for AI features)"
    echo "  - DATABASE_URL (PostgreSQL connection)"
    echo ""
  fi
}

get_pid() {
  if [ -f "$PID_FILE" ]; then
    cat "$PID_FILE"
  else
    echo ""
  fi
}

is_running() {
  local pid=$(get_pid)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    return 0
  else
    return 1
  fi
}

# ============================================================================
# Commands
# ============================================================================

start() {
  print_header
  echo -e "${BLUE}Starting Development Server...${NC}"
  echo ""

  # Check if already running
  if is_running; then
    local pid=$(get_pid)
    print_error "Server is already running (PID: $pid)"
    print_info "Use './dev.sh stop' to stop it first"
    return 1
  fi

  # Check dependencies
  check_dependencies

  # Check environment
  check_env_file

  # Install dependencies if needed
  if [ ! -d "$APP_DIR/node_modules" ]; then
    print_info "Installing dependencies..."
    cd "$APP_DIR"
    npm install
    print_success "Dependencies installed"
  fi

  # Start database
  print_info "Starting database..."
  if [ "$USE_REMOTE_DB" = true ]; then
    print_info "Using remote database from DATABASE_URL"
    # Test database connection
    cd "$APP_DIR"
    if [ -f "node_modules/.bin/prisma" ]; then
      print_info "Testing database connection..."
      if npx prisma db push --accept-data-loss 2>&1 | grep -q "error"; then
        print_error "Cannot connect to remote database. Check DATABASE_URL in .env.server"
        return 1
      fi
      print_success "Connected to remote database"
    else
      print_info "Prisma not found. Run 'npm install' in template/app first."
      print_info "Skipping database migration."
    fi
  elif [ "$IS_WINDOWS" = true ] && [ "$USE_WSL" = true ]; then
    # Use WSL to run Wasp database commands
    print_info "Starting database via WSL..."
    cd "$APP_DIR"
    wsl bash -c "cd '$PWD' && wasp db start --detached" 2>/dev/null || print_info "Database may already be running"

    # Run database migrations
    print_info "Running database migrations via WSL..."
    wsl bash -c "cd '$PWD' && wasp db migrate-dev" 2>/dev/null || print_info "Migrations may already be applied"
  elif [ "$IS_WINDOWS" = true ]; then
    # Use Docker for database on Windows (fallback if no WSL)
    cd "$SCRIPT_DIR"
    if command -v docker-compose &> /dev/null; then
      docker-compose up -d postgres
    else
      docker compose up -d postgres
    fi
    print_success "PostgreSQL started via Docker"

    # Wait for database to be ready
    print_info "Waiting for database to be ready..."
    sleep 5

    # Set DATABASE_URL if not already set
    if ! grep -q "^DATABASE_URL=" "$APP_DIR/.env.server" 2>/dev/null; then
      echo "" >> "$APP_DIR/.env.server"
      echo "DATABASE_URL=postgresql://wasp:wasp@localhost:5432/opensaas" >> "$APP_DIR/.env.server"
      print_success "DATABASE_URL configured in .env.server"
    fi

    # Run migrations with Prisma directly
    print_info "Running database migrations..."
    cd "$APP_DIR"
    if [ -f "node_modules/.bin/prisma" ]; then
      npx prisma db push --accept-data-loss 2>/dev/null || print_info "Migrations may already be applied"
    else
      print_info "Prisma not found. Run 'npm install' in template/app first."
    fi
  else
    # Use Wasp for database on Linux/Mac
    cd "$APP_DIR"
    wasp db start --detached 2>/dev/null || print_info "Database may already be running"

    # Run database migrations
    print_info "Running database migrations..."
    wasp db migrate-dev 2>/dev/null || print_info "Migrations may already be applied"
  fi

  # Start development server
  if [ "$IS_WINDOWS" = true ] && [ "$USE_WSL" = true ]; then
    print_info "Starting Wasp development server via WSL..."
    cd "$APP_DIR"

    # Start in background and save PID
    nohup wsl bash -c "cd '$PWD' && wasp start" > "$LOG_FILE" 2>&1 &
    local pid=$!
    echo "$pid" > "$PID_FILE"

    # Wait a moment for server to start
    sleep 5

    # Check if server started successfully
    if is_running; then
      print_success "Development server started successfully!"
      echo ""
      print_info "Server details:"
      echo "  - PID: $pid"
      echo "  - URL: http://localhost:3000"
      if [ "$USE_REMOTE_DB" = true ]; then
        echo "  - Database: Remote PostgreSQL (192.168.0.105:5433)"
      else
        echo "  - Database: Wasp managed database"
      fi
      echo "  - Running in: WSL"
      echo "  - Log: $LOG_FILE"
      echo ""
      print_info "Useful commands:"
      echo "  - View logs: tail -f $LOG_FILE"
      echo "  - Stop server: ./dev.sh stop"
      echo "  - Restart: ./dev.sh restart"
    else
      print_error "Server failed to start. Check logs:"
      echo "  tail -20 $LOG_FILE"
      rm -f "$PID_FILE"
      return 1
    fi
  elif [ "$USE_REMOTE_DB" = true ] || ([ "$IS_WINDOWS" = true ] && [ "$USE_WSL" != true ]); then
    print_info "Starting development server..."
    cd "$APP_DIR"

    # Check if npm run dev exists
    if grep -q '"dev"' package.json 2>/dev/null; then
      # Start in background and save PID
      nohup npm run dev > "$LOG_FILE" 2>&1 &
      local pid=$!
      echo "$pid" > "$PID_FILE"

      # Wait a moment for server to start
      sleep 3

      # Check if server started successfully
      if is_running; then
        print_success "Development server started successfully!"
        echo ""
        print_info "Server details:"
        echo "  - PID: $pid"
        echo "  - URL: http://localhost:3000"
        if [ "$USE_REMOTE_DB" = true ]; then
          echo "  - Database: Remote PostgreSQL"
        else
          echo "  - Database: PostgreSQL (Docker) on port 5432"
        fi
        echo "  - Log: $LOG_FILE"
        echo ""
        print_info "Useful commands:"
        echo "  - View logs: tail -f $LOG_FILE"
        echo "  - Stop server: ./dev.sh stop"
        echo "  - Restart: ./dev.sh restart"
        if [ "$IS_WINDOWS" = true ] && [ "$USE_REMOTE_DB" != true ]; then
          echo "  - Stop database: docker-compose down"
        fi
      else
        print_error "Server failed to start. Check logs:"
        echo "  tail -20 $LOG_FILE"
        rm -f "$PID_FILE"
        return 1
      fi
    else
      print_error "No 'dev' script found in package.json"
      print_info "Please add a dev script or use Wasp CLI on Linux/macOS"
      return 1
    fi
  else
    # Linux/Mac: Use Wasp
    print_info "Starting Wasp development server..."
    cd "$APP_DIR"

    # Start in background and save PID
    nohup wasp start > "$LOG_FILE" 2>&1 &
    local pid=$!
    echo "$pid" > "$PID_FILE"

    # Wait a moment for server to start
    sleep 3

    # Check if server started successfully
    if is_running; then
      print_success "Development server started successfully!"
      echo ""
      print_info "Server details:"
      echo "  - PID: $pid"
      echo "  - URL: http://localhost:3000"
      echo "  - Log: $LOG_FILE"
      echo ""
      print_info "Useful commands:"
      echo "  - View logs: tail -f $LOG_FILE"
      echo "  - Stop server: ./dev.sh stop"
      echo "  - Restart: ./dev.sh restart"
    else
      print_error "Server failed to start. Check logs:"
      echo "  tail -20 $LOG_FILE"
      rm -f "$PID_FILE"
      return 1
    fi
  fi
}

stop() {
  print_header
  echo -e "${BLUE}Stopping Development Server...${NC}"
  echo ""

  if ! is_running; then
    print_info "Server is not running"
    rm -f "$PID_FILE"
    return 0
  fi

  local pid=$(get_pid)

  # Stop Wasp server
  print_info "Stopping Wasp server (PID: $pid)..."
  kill "$pid" 2>/dev/null || true

  # Wait for process to stop
  local count=0
  while is_running && [ $count -lt 10 ]; do
    sleep 1
    count=$((count + 1))
  done

  # Force kill if still running
  if is_running; then
    print_info "Force killing server..."
    kill -9 "$pid" 2>/dev/null || true
  fi

  # Stop database (only on Linux/Mac with Wasp)
  if [ "$IS_WINDOWS" != true ]; then
    print_info "Stopping database..."
    cd "$APP_DIR"
    wasp db stop 2>/dev/null || true
  fi

  # Cleanup
  rm -f "$PID_FILE"

  print_success "Development server stopped"

  if [ "$IS_WINDOWS" = true ]; then
    print_info "Note: PostgreSQL container is still running. To stop it:"
    echo "  docker-compose down"
  fi
}

restart() {
  print_header
  echo -e "${BLUE}Restarting Development Server...${NC}"
  echo ""

  stop
  echo ""
  sleep 2
  start
}

status() {
  print_header
  echo -e "${BLUE}Server Status${NC}"
  echo ""

  if is_running; then
    local pid=$(get_pid)
    print_success "Server is running"
    echo ""
    print_info "Details:"
    echo "  - PID: $pid"
    echo "  - URL: http://localhost:3000"
    echo "  - Log: $LOG_FILE"
    echo ""

    # Show last few log lines
    if [ -f "$LOG_FILE" ]; then
      echo -e "${YELLOW}Recent logs:${NC}"
      tail -10 "$LOG_FILE"
    fi
  else
    print_info "Server is not running"
    rm -f "$PID_FILE"
  fi
}

logs() {
  if [ ! -f "$LOG_FILE" ]; then
    print_error "No log file found"
    exit 1
  fi

  print_info "Showing last 50 lines of $LOG_FILE"
  echo ""
  tail -50 "$LOG_FILE"
}

clean() {
  print_header
  echo -e "${BLUE}Cleaning Development Environment...${NC}"
  echo ""

  # Stop server if running
  if is_running; then
    stop
    echo ""
  fi

  # Remove node_modules
  if [ -d "$APP_DIR/node_modules" ]; then
    print_info "Removing node_modules..."
    rm -rf "$APP_DIR/node_modules"
    print_success "node_modules removed"
  fi

  # Remove generated files
  print_info "Removing generated files..."
  rm -rf "$APP_DIR/.wasp"
  rm -f "$PID_FILE"
  rm -f "$LOG_FILE"
  print_success "Generated files removed"

  print_success "Environment cleaned"
}

help() {
  print_header
  echo -e "${BLUE}Usage:${NC} ./dev.sh [command]"
  echo ""
  echo -e "${BLUE}Commands:${NC}"
  echo "  start       Start the development server"
  echo "  stop        Stop the development server"
  echo "  restart     Restart the development server"
  echo "  status      Show server status"
  echo "  logs        Show recent logs"
  echo "  clean       Clean development environment"
  echo "  help        Show this help message"
  echo ""
  echo -e "${BLUE}Examples:${NC}"
  echo "  ./dev.sh start       # Start the server"
  echo "  ./dev.sh stop        # Stop the server"
  echo "  ./dev.sh restart     # Restart the server"
  echo "  ./dev.sh logs        # View logs"
  echo ""
}

# ============================================================================
# Main
# ============================================================================

case "${1:-}" in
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
  clean)
    clean
    ;;
  help|--help|-h)
    help
    ;;
  *)
    help
    exit 1
    ;;
esac
