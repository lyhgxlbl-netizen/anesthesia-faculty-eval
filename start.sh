#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

PORT="${EVAL_PORT:-8765}"
HOST="${EVAL_HOST:-0.0.0.0}"

echo "============================================================"
echo " 温州市中心医院麻醉专业基地 — 师资客观评价系统 (Gemini neon)"
echo "============================================================"
echo " 本机访问: http://127.0.0.1:${PORT}"
LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
if [[ -n "${LAN_IP}" ]]; then
  echo " 局域网访问: http://${LAN_IP}:${PORT}"
fi
echo " 数据库路径: ${EVAL_DB_PATH:-${DIR}/data/faculty_eval.db}"
echo "============================================================"

exec python3 -m uvicorn app.main:app --host "$HOST" --port "$PORT"
