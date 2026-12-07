#!/usr/bin/env bash
# 构建 Windows 启动器 GomokuArena.exe
#
# 可选代码签名（消除 SmartScreen 提示的唯一根治方式，需要自有证书）：
#   SIGN_CERT=/path/to/cert.pfx SIGN_PASSWORD=xxxx ./launcher/build.sh
# 未提供 SIGN_CERT 时跳过签名，双击仍会出现“发布者未知”提示。
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$ROOT/runtime"
windres -I "$ROOT" "$ROOT/launcher/resource.rc" -O coff -o "$ROOT/runtime/launcher-resource.o"
g++ -O2 -std=c++17 -municode -mwindows -static -static-libgcc -static-libstdc++ \
  "$ROOT/launcher/launcher.cpp" "$ROOT/runtime/launcher-resource.o" \
  -o "$ROOT/GomokuArena.exe" -lwinhttp -lws2_32 -s
printf 'Built %s\n' "$ROOT/GomokuArena.exe"

if [[ -n "${SIGN_CERT:-}" ]]; then
  if [[ ! -f "$SIGN_CERT" ]]; then
    printf 'SIGN_CERT 指向的文件不存在：%s\n' "$SIGN_CERT" >&2
    exit 1
  fi
  SIGNTOOL="${SIGNTOOL:-$(command -v signtool || true)}"
  if [[ -z "$SIGNTOOL" ]]; then
    for candidate in \
      "/c/Program Files (x86)/Windows Kits/10/bin/10.0.22621.0/x64/signtool.exe" \
      "/c/Program Files (x86)/Windows Kits/10/bin/10.0.19041.0/x64/signtool.exe"; do
      if [[ -x "$candidate" ]]; then SIGNTOOL="$candidate"; break; fi
    done
  fi
  if [[ -z "$SIGNTOOL" ]]; then
    printf '未找到 signtool.exe，请安装 Windows SDK 或设置 SIGNTOOL 环境变量。\n' >&2
    exit 1
  fi
  if [[ -n "${SIGN_PASSWORD:-}" ]]; then
    "$SIGNTOOL" sign /fd SHA256 /f "$SIGN_CERT" /p "$SIGN_PASSWORD" \
      /tr http://timestamp.digicert.com /td SHA256 "$ROOT/GomokuArena.exe"
  else
    "$SIGNTOOL" sign /fd SHA256 /f "$SIGN_CERT" \
      /tr http://timestamp.digicert.com /td SHA256 "$ROOT/GomokuArena.exe"
  fi
  "$SIGNTOOL" verify /pa "$ROOT/GomokuArena.exe"
  printf 'Signed with %s\n' "$SIGN_CERT"
else
  printf '提示：未提供 SIGN_CERT，跳过签名；SmartScreen 会提示“发布者未知”。\n'
fi
