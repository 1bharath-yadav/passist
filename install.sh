#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
OS="$(uname -s)"
BIN_DIR="$HOME/.local/bin"
if [[ -n "${XDG_STATE_HOME:-}" ]]; then STATE_DIR="$XDG_STATE_HOME/passist"
elif [[ "$OS" == Darwin ]]; then STATE_DIR="$HOME/Library/Application Support/Passist/state"
else STATE_DIR="$HOME/.local/state/passist"; fi
SERVICE_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

install_file() {
  local mode="$1" source="$2" destination="$3"
  mkdir -p "$(dirname -- "$destination")"
  install -m "$mode" "$source" "$destination"
}

# Node.js is required.
command -v node >/dev/null || { echo 'Node.js >= 22.22.2 is required.' >&2; exit 1; }
NODE_VER="$(node -e 'process.stdout.write(process.versions.node)')"
if ! node -e 'const [a,b,c]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&(b>22||(b===22&&c>=2)))?0:1)'; then
  echo "Node.js >= 22.22.2 required (found $NODE_VER)." >&2; exit 1
fi

# Dependencies.
mkdir -p "$BIN_DIR" "$STATE_DIR"
(cd "$ROOT" && npm run setup --silent)

# CLI tools.
install_file 755 "$ROOT/bin/passist-ctl" "$BIN_DIR/passist-ctl"
install_file 755 "$ROOT/bin/passist-dispatch.sh" "$BIN_DIR/passist-dispatch.sh"

# Remove legacy Rust binaries if present.
rm -f "$BIN_DIR/passist" "$BIN_DIR/omarchy-ai"

# Linux systemd services.
if command -v systemctl >/dev/null && [[ "$OS" == Linux ]]; then
  command -v curl >/dev/null || { echo 'curl is required for gateway health checks.' >&2; exit 1; }
  command -v python3 >/dev/null || { echo 'python3 is required for gateway health checks.' >&2; exit 1; }
  mkdir -p "$SERVICE_DIR"
  UNIT_ROOT="$(printf '%s' "${ROOT//%/%%}" | sed 's/[&|\\]/\\&/g')"

  systemctl --user disable --now passist.service >/dev/null 2>&1 || true
  install_file 644 "$ROOT/packaging/systemd/passist.service" "$SERVICE_DIR/passist.service"
  sed -i "s|^WorkingDirectory=.*|WorkingDirectory=$UNIT_ROOT|" "$SERVICE_DIR/passist.service"

  install_file 644 "$ROOT/packaging/systemd/passist-s2s.service" "$SERVICE_DIR/passist-s2s.service"
  sed -i "s|^WorkingDirectory=.*|WorkingDirectory=$UNIT_ROOT|" "$SERVICE_DIR/passist-s2s.service"

  systemctl --user daemon-reload
  CFG_ENV="${QWAUDIO_CONFIG_DIR:-$HOME/.config/qwaudio}/config.env"
  if [[ -f "$CFG_ENV" ]] && grep -Eq '^QWEN_AUDIO_REALTIME_PROVIDER=speech-to-speech\s*$' "$CFG_ENV"; then
    systemctl --user enable --now passist-s2s.service || true
  fi
  if ! systemctl --user enable --now passist.service; then
    echo 'Failed to start passist.service.' >&2; exit 1
  fi
  HEALTH_OK=0
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 2 http://127.0.0.1:3101/api/health 2>/dev/null |
      python3 -c 'import json,sys; d=json.load(sys.stdin); raise SystemExit(0 if d.get("ok") else 1)' 2>/dev/null; then
      HEALTH_OK=1; break
    fi
    sleep 0.5
  done
  if (( ! HEALTH_OK )); then
    journalctl --user -u passist -n 20 --no-pager >&2 || true
    echo 'Gateway did not become healthy within 15 seconds.' >&2; exit 1
  fi
fi

# macOS LaunchAgent.
if [[ "$OS" == Darwin ]]; then
  command -v launchctl >/dev/null && command -v python3 >/dev/null || { echo 'macOS requires launchctl and python3.' >&2; exit 1; }
  AGENT_DIR="$HOME/Library/LaunchAgents"
  AGENT_FILE="$AGENT_DIR/app.passist.assistant.plist"
  LOG_DIR="$STATE_DIR/logs"
  mkdir -p "$AGENT_DIR" "$LOG_DIR"
  python3 - "$ROOT" "$LOG_DIR" "$AGENT_FILE" <<'PLIST_SCRIPT'
import os, plistlib, sys
root, log_dir, output = sys.argv[1:]
data = {
    'Label': 'app.passist.assistant',
    'ProgramArguments': ['/usr/bin/env', 'npm', 'start', '--silent'],
    'WorkingDirectory': root,
    'RunAtLoad': True,
    'KeepAlive': True,
    'EnvironmentVariables': {
        'HOME': os.path.expanduser('~'),
        'HOST': '127.0.0.1',
        'PORT': '3101',
        'PATH': '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
    },
    'StandardOutPath': os.path.join(log_dir, 'passist.log'),
    'StandardErrorPath': os.path.join(log_dir, 'passist.err'),
}
with open(output, 'wb') as f:
    plistlib.dump(data, f, sort_keys=False)
os.chmod(output, 0o644)
PLIST_SCRIPT
  launchctl bootout "gui/$(id -u)/app.passist.assistant" >/dev/null 2>&1 || true
  launchctl bootstrap "gui/$(id -u)" "$AGENT_FILE"
  launchctl enable "gui/$(id -u)/app.passist.assistant"
  launchctl kickstart -k "gui/$(id -u)/app.passist.assistant"
fi

# Omarchy QML plugin.
if [[ -d "${XDG_CONFIG_HOME:-$HOME/.config}/omarchy/plugins" ]]; then
  "$ROOT/omarchy-ui/sync.sh"
fi

printf '\nPassist installed.\n'
