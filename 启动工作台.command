#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

echo "=================================================="
echo "  微信贴图号本地工作台 · 社区代表作版（Yogi 开源）"
echo "=================================================="
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 检测到当前电脑未安装 Node.js。"
  echo "请先前往 https://nodejs.org 下载并安装 LTS 长期支持版，安装完成后重新双击本脚本。"
  read -r -p "按回车键退出..."
  exit 1
fi

if [ ! -d "node_modules/@resvg/resvg-js" ]; then
  echo "[首次运行] 正在通过国内镜像自动安装封面渲染依赖（@resvg/resvg-js）..."
  npm install --registry=https://registry.npmmirror.com
fi

echo "[启动中] 正在启动本地工作台，启动成功后将自动打开浏览器..."
OPEN_BROWSER=1 node server.mjs
