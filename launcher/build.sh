#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$ROOT/runtime"
windres -I "$ROOT" "$ROOT/launcher/resource.rc" -O coff -o "$ROOT/runtime/launcher-resource.o"
g++ -O2 -std=c++17 -municode -mwindows -static -static-libgcc -static-libstdc++ \
  "$ROOT/launcher/launcher.cpp" "$ROOT/runtime/launcher-resource.o" \
  -o "$ROOT/GomokuArena.exe" -lwinhttp -s
printf 'Built %s\n' "$ROOT/GomokuArena.exe"
