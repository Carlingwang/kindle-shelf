#!/bin/zsh
set -e

cd "$(dirname "$0")"

if curl -fsS --max-time 2 "http://127.0.0.1:8080/kindle" >/dev/null 2>&1; then
  echo "Kindle 书架已经在运行。"
  echo "电脑管理地址：http://localhost:8080"
  open "http://localhost:8080"
  exit 0
fi

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "没有找到 Node.js。请先安装 Node.js，再重新双击启动。"
  read -r "?按回车键退出..."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "首次运行，正在准备程序..."
  npm install
fi

if [ ! -f .next/BUILD_ID ] || find app lib -type f -newer .next/BUILD_ID | grep -q .; then
  echo "正在更新 Kindle 书架..."
  npm run build
fi

LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
echo ""
echo "Kindle 书架已经启动"
echo "电脑管理地址：http://localhost:8080"
if [ -n "$LAN_IP" ]; then
  echo "Kindle 下载地址：http://${LAN_IP}:8080"
fi
echo ""
echo "请保持这个窗口开启；需要停止时按 Control+C。"

open "http://localhost:8080"
exec npm start
