#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/opt/flownet"
PROFILE_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/flownet/profile"
mkdir -p "$PROFILE_DIR"

# Prevent Firefox Troubleshoot Mode dialog after unclean shutdowns
if [[ -f "$PROFILE_DIR/prefs.js" ]]; then
  grep -v "recent_crashes" "$PROFILE_DIR/prefs.js" > "$PROFILE_DIR/prefs.js.tmp" 2>/dev/null || true
  mv "$PROFILE_DIR/prefs.js.tmp" "$PROFILE_DIR/prefs.js"
fi

exec "$APP_DIR/runtime/firefox" \
  -no-remote \
  -profile "$PROFILE_DIR" \
  -chrome "chrome://flownet/content/canvas.xhtml" \
  "$@"
