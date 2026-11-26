#!/bin/bash
# Double-click to start the web chat with the real assistant, then open http://127.0.0.1:8787
set -euo pipefail
demo_root="$(cd "$(dirname "$0")" && pwd)"
exec /bin/bash "$demo_root/../scripts/web/start.sh"
