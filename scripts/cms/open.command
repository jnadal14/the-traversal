#!/bin/bash
# Double-click to open the site editor. Close this window to stop it.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
command -v node >/dev/null || { echo "The editor needs Node.js: https://nodejs.org"; exit 1; }
[ -d ../node_modules ] || npm install --prefix .. --no-audit --no-fund || echo "Image tools not installed: adding photographs will not work."
exec node server.mjs "$@"
