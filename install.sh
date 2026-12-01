#!/usr/bin/env bash
# 灵答 LingDa 一键安装脚本
#
#   curl -fsSL https://raw.githubusercontent.com/SikeFix/lingda/main/install.sh | bash
#
# 可用环境变量（全部可选，不设置时交互询问或使用默认值）：
#   LINGDA_DIR        安装目录，默认 /opt/lingda
#   LINGDA_REF        代码版本（分支或 tag），默认 main
#   PUBLIC_URL        对外访问地址，默认 http://<本机IP>:<端口>
#   LINGDA_PORT       宿主机端口，默认 19501
#   LLM_BASE_URL / LLM_API_KEY / LLM_MODELS   平台默认模型（OpenAI 兼容接口）
#   LINGDA_YES=1      非交互模式，全部使用默认值
#   LINGDA_SRC        使用本地已克隆的源码目录，不从 GitHub 下载
#
# 重复执行即为升级：保留 deploy/.env 与 data/ 数据，拉取最新镜像后重启。
set -euo pipefail

REPO="SikeFix/lingda"
DIR="${LINGDA_DIR:-/opt/lingda}"
REF="${LINGDA_REF:-main}"
PORT="${LINGDA_PORT:-19501}"

c_blue=$'\033[1;34m'; c_green=$'\033[1;32m'; c_yellow=$'\033[1;33m'; c_red=$'\033[1;31m'; c_off=$'\033[0m'
info() { echo "${c_blue}==>${c_off} $*"; }
ok() { echo "${c_green}✔${c_off} $*"; }
warn() { echo "${c_yellow}!${c_off} $*"; }
die() { echo "${c_red}✘ $*${c_off}" >&2; exit 1; }

# 通过 curl | bash 运行时 stdin 是脚本本身，交互输入改从终端读
TTY=/dev/tty
interactive() { [ -z "${LINGDA_YES:-}" ] && [ -r "$TTY" ]; }
ask() { # ask <提示> <默认值>
  local answer=""
  if interactive; then
    read -r -p "$1 [${2}]: " answer <"$TTY" || true
  fi
  echo "${answer:-$2}"
}
ask_secret() {
  local answer=""
  if interactive; then
    read -r -s -p "$1（输入不显示，可留空）: " answer <"$TTY" || true
    echo >"$TTY"
  fi
  echo "$answer"
}

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null || die "请用 root 运行，或先安装 sudo"
  SUDO="sudo"
fi

echo
echo "  ${c_blue}灵答 LingDa${c_off} · 开源 AI 客服 Agent 平台"
echo "  https://github.com/${REPO}"
echo

# ---------- 1. 环境检查 ----------
[ "$(uname -s)" = "Linux" ] || warn "安装脚本面向 Linux 服务器，其他系统请参考 README 手动部署"
case "$(uname -m)" in
  x86_64 | amd64) ;;
  *) warn "官方镜像目前只提供 linux/amd64，$(uname -m) 需要自行构建镜像（见 README）" ;;
esac

mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0)
if [ "$mem_mb" -gt 0 ] && [ "$mem_mb" -lt 1800 ]; then
  warn "内存 ${mem_mb}MB，建议至少 2GB"
fi
command -v curl >/dev/null || die "需要 curl"
command -v tar >/dev/null || die "需要 tar"

if ! command -v docker >/dev/null; then
  warn "未检测到 Docker"
  if [ "$(ask "是否用 Docker 官方脚本自动安装 Docker？(y/n)" "y")" = "y" ]; then
    info "安装 Docker（get.docker.com）…"
    curl -fsSL https://get.docker.com | $SUDO sh
    $SUDO systemctl enable --now docker 2>/dev/null || true
  else
    die "请先安装 Docker 与 Docker Compose 插件：https://docs.docker.com/engine/install/"
  fi
fi
DOCKER="docker"
docker info >/dev/null 2>&1 || DOCKER="$SUDO docker"
$DOCKER compose version >/dev/null 2>&1 || die "需要 Docker Compose v2（docker compose 命令）"
ok "Docker $($DOCKER version --format '{{.Server.Version}}' 2>/dev/null || echo '')"

# ---------- 2. 下载部署文件 ----------
info "安装到 ${DIR}"
$SUDO mkdir -p "$DIR"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if [ -n "${LINGDA_SRC:-}" ]; then
  src="$LINGDA_SRC"
  [ -f "$src/deploy/docker-compose.yml" ] || die "LINGDA_SRC 不是灵答源码目录：$src"
else
  curl -fsSL "https://codeload.github.com/${REPO}/tar.gz/${REF}" -o "$tmp/src.tgz" || die "下载源码失败，请检查网络或 LINGDA_REF"
  tar -xzf "$tmp/src.tgz" -C "$tmp"
  src=$(find "$tmp" -mindepth 1 -maxdepth 1 -type d | head -n1)
fi
# 只同步部署相关文件，保留已有的 deploy/.env 和 data/
$SUDO mkdir -p "$DIR/deploy" "$DIR/data/files" "$DIR/data/postgres" "$DIR/data/redis"
for f in docker-compose.yml backup.sh .env.example; do
  $SUDO cp "$src/deploy/$f" "$DIR/deploy/$f"
done
$SUDO cp "$src/install.sh" "$DIR/install.sh"
$SUDO chmod +x "$DIR/deploy/backup.sh" "$DIR/install.sh"
# 应用以 node 用户（uid 1000）运行，需要能写上传目录
$SUDO chown -R 1000:1000 "$DIR/data/files"
ok "部署文件就绪"

# ---------- 3. 生成配置 ----------
ENV_FILE="$DIR/deploy/.env"
rand_hex() {
  if command -v openssl >/dev/null; then openssl rand -hex 32; else head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; fi
}

if $SUDO test -f "$ENV_FILE"; then
  ok "保留已有配置 ${ENV_FILE}（升级模式）"
else
  ip=$(curl -fsS --max-time 4 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo localhost)
  public_url="${PUBLIC_URL:-$(ask "对外访问地址（有域名就填 https://你的域名）" "http://${ip}:${PORT}")}"
  public_url="${public_url%/}"
  # 用域名访问时一般前面有 Nginx/Caddy 反代，端口只监听本机；直接用 IP:端口访问时对外监听
  bind="127.0.0.1"
  case "$public_url" in
    *":${PORT}"*) bind="0.0.0.0" ;;
  esac

  echo
  info "配置平台默认大模型（任意 OpenAI 兼容接口：DeepSeek、通义千问、Kimi、OpenAI、本地 Ollama 等）"
  echo "  也可以跳过，安装后在「团队 → 模型」或「平台管理 → 平台模型」里添加。"
  llm_base="${LLM_BASE_URL:-$(ask "接口地址 Base URL" "https://api.deepseek.com/v1")}"
  llm_models="${LLM_MODELS:-$(ask "模型 ID（多个用逗号分隔）" "deepseek-chat")}"
  llm_key="${LLM_API_KEY:-$(ask_secret "API Key")}"

  tmp_env="$tmp/env"
  cat >"$tmp_env" <<EOF
# 由 install.sh 于 $(date '+%F %T') 生成。完整说明见 .env.example
PUBLIC_URL=${public_url}
LINGDA_PORT=${PORT}
LINGDA_BIND=${bind}

MASTER_KEY=$(rand_hex)
SESSION_SECRET=$(rand_hex)
POSTGRES_PASSWORD=$(rand_hex | cut -c1-32)

ALLOW_SIGNUP=false
BILLING_ENABLED=false

PLATFORM_LLM_NAME=Default
PLATFORM_LLM_BASE_URL=${llm_key:+${llm_base}}
PLATFORM_LLM_API_KEY=${llm_key}
PLATFORM_LLM_MODELS=${llm_key:+${llm_models}}
EOF
  # 属主设为当前用户：非 root 用户（在 docker 组里）也能直接运行 docker compose
  $SUDO install -m 600 -o "$(id -u)" -g "$(id -g)" "$tmp_env" "$ENV_FILE"
  ok "已生成 ${ENV_FILE}（含随机密钥，请妥善备份；丢失 MASTER_KEY 将无法解密已保存的凭据）"
fi

# ---------- 4. 拉取镜像并启动 ----------
cd "$DIR/deploy"
info "拉取镜像…"
$DOCKER compose pull || die "拉取镜像失败。国内服务器可设置 Docker 镜像加速，或在 .env 中把 LINGDA_IMAGE 换成可访问的仓库"
info "启动服务…"
$DOCKER compose up -d --no-build

port_in_env=$($SUDO sh -c "grep -E '^LINGDA_PORT=' '$ENV_FILE' | cut -d= -f2" || true)
port_in_env="${port_in_env:-$PORT}"
info "等待服务就绪（首次启动会初始化数据库）…"
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:${port_in_env}/api/health" >/dev/null 2>&1; then
    url=$($SUDO sh -c "grep -E '^PUBLIC_URL=' '$ENV_FILE' | cut -d= -f2-")
    echo
    ok "灵答已启动！"
    echo
    echo "  打开 ${c_green}${url}/login${c_off}"
    echo "  第一个注册的账号自动成为平台管理员。"
    if $SUDO grep -q '^LINGDA_BIND=127.0.0.1' "$ENV_FILE"; then
      echo
      warn "服务只监听本机 127.0.0.1:${port_in_env}，请用 Nginx/Caddy 把你的域名反代过去，例如 Caddy："
      echo "      ${url#*://} { reverse_proxy 127.0.0.1:${port_in_env} }"
    fi
    echo
    echo "  配置文件  ${ENV_FILE}"
    echo "  查看日志  cd ${DIR}/deploy && docker compose logs -f server"
    echo "  升级      重新运行本脚本，或 cd ${DIR}/deploy && docker compose pull && docker compose up -d"
    echo "  备份      ${DIR}/deploy/backup.sh（建议加入 crontab）"
    echo
    echo "  觉得有用的话，欢迎到 https://github.com/${REPO} 点个 ⭐ Star！"
    echo
    exit 0
  fi
  sleep 3
done
die "服务在 3 分钟内没有就绪，请查看日志：cd ${DIR}/deploy && docker compose logs --tail 100 server"
