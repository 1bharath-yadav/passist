#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "$0")" && pwd)"
PROJECT="$(cd -- "$ROOT/.." && pwd)"
PLUGIN="${PASSIST_PLUGIN_DIR:-$HOME/.config/omarchy/plugins/omarchy-ai}"

[[ -f "$PLUGIN/manifest.json" ]] || {
  printf 'Passist plugin is not installed: %s\n' "$PLUGIN" >&2
  exit 1
}

STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/passist"
mkdir -p "$STATE_DIR"

install -D -m 0644 "$ROOT/BarWidget.qml" "$PLUGIN/BarWidget.qml"
printf '%s\n' "$PROJECT" > "$PLUGIN/passist-root.txt"
install -D -m 0644 "$ROOT/AssistantPanel.qml" "$PLUGIN/ui/AssistantPanel.qml"
install -D -m 0644 "$ROOT/assets/robot.svg" "$PLUGIN/assets/robot.svg"
install -D -m 0644 "$ROOT/assets/robot-idle.svg" "$PLUGIN/assets/robot-idle.svg"
install -D -m 0644 "$ROOT/assets/robot-active.svg" "$PLUGIN/assets/robot-active.svg"

rm -rf "$PLUGIN/ui/components"
mkdir -p "$PLUGIN/ui/components"
for file in "$ROOT"/components/*.qml "$ROOT"/components/*.js; do
  [[ -f "$file" ]] || continue
  install -m 0644 "$file" "$PLUGIN/ui/components/$(basename "$file")"
done

mkdir -p "$PLUGIN/assets/icons" "$PLUGIN/assets/providers"
for file in "$PROJECT"/assets/icons/*.svg "$PROJECT"/assets/providers/*.svg; do
  [[ -f "$file" ]] || continue
  install -m 0644 "$file" "$PLUGIN/assets/$(basename "$(dirname "$file")")/$(basename "$file")"
done

rm -f "$PLUGIN/ui/assets/robot.svg"
rmdir "$PLUGIN/ui/assets" 2>/dev/null || true

if [[ "${PASSIST_SKIP_VALIDATE:-0}" != "1" ]]; then
  omarchy plugin validate "$PLUGIN"
fi
if [[ "${PASSIST_SKIP_SHELL_RELOAD:-0}" != "1" ]] && command -v quickshell >/dev/null 2>&1; then
  quickshell ipc -p /usr/share/omarchy/shell call shell rescanPlugins
fi
printf 'Synced Passist UI from %s\n' "$ROOT"
