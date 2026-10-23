#!/bin/bash
# 执行 scan-ops 操作。
# 用法：
#   ./scripts/run-scan-ops.sh --target risk-warning
#   ./scripts/run-scan-ops.sh --module real-time-protection --mode rule
#   ./scripts/run-scan-ops.sh --target risk-warning --mode rule --headed

set -e

cd "$(dirname "$0")/.."

echo "[scan-ops] 运行：npx tsx agent/cli.ts scan-ops $*"
npx tsx agent/cli.ts scan-ops "$@"
