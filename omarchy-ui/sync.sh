#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "$0")" && pwd)"
PROJECT="$(cd -- "$ROOT/.." && pwd)"
PLUGIN="$HOME/.config/omarchy/plugins/omarchy-ai"

[[ -f "$PLUGIN/manifest.json" ]] || {
  printf 'Passist plugin is not installed: %s\n' "$PLUGIN" >&2
  exit 1
}

STATE_DIR="$HOME/.local/state/passist"
mkdir -p "$STATE_DIR"
if [[ ! -f "$STATE_DIR/active-session.json" ]]; then
  printf '{"session_id":"voice-default"}\n' > "$STATE_DIR/active-session.json"
  chmod 600 "$STATE_DIR/active-session.json"
fi
if [[ ! -f "$STATE_DIR/live-transcript.json" ]]; then
  printf '{"id":"","status":"idle","session_id":"","text":"","response":"","updated_at_ms":0}\n' > "$STATE_DIR/live-transcript.json"
  chmod 600 "$STATE_DIR/live-transcript.json"
fi

install -D -m 0644 "$ROOT/BarWidget.qml" "$PLUGIN/BarWidget.qml"
# Point the widget at this clone (PASSIST_ROOT still overrides it).
QML_ROOT="$(printf '%s' "$PROJECT" | sed 's/[&|\\"]/\\&/g')"
sed -i "s|(Quickshell.env(\"HOME\") + \"/projects/passist\")|\"$QML_ROOT\"|" "$PLUGIN/BarWidget.qml"
install -D -m 0644 "$ROOT/AssistantPanel.qml" "$PLUGIN/ui/AssistantPanel.qml"
install -D -m 0644 "$ROOT/assets/robot.svg" "$PLUGIN/assets/robot.svg"
install -D -m 0644 "$ROOT/assets/robot-idle.svg" "$PLUGIN/assets/robot-idle.svg"
install -D -m 0644 "$ROOT/assets/robot-active.svg" "$PLUGIN/assets/robot-active.svg"

# Deploy the actual shared components, not just the Markdown renderer.
rm -rf "$PLUGIN/ui/components"
mkdir -p "$PLUGIN/ui/components"
for file in "$ROOT"/components/*.qml "$ROOT"/components/*.js; do
  [[ -f "$file" ]] || continue
  install -m 0644 "$file" "$PLUGIN/ui/components/$(basename "$file")"
done

# Keep all runtime icons in one asset tree shared by the bar and panel.
mkdir -p "$PLUGIN/assets/icons" "$PLUGIN/assets/providers"
for file in "$PROJECT"/assets/icons/*.svg "$PROJECT"/assets/providers/*.svg; do
  [[ -f "$file" ]] || continue
  install -m 0644 "$file" "$PLUGIN/assets/$(basename "$(dirname "$file")")/$(basename "$file")"
done

# Remove the redundant robot copy used by the old panel implementation.
rm -f "$PLUGIN/ui/assets/robot.svg"
rmdir "$PLUGIN/ui/assets" 2>/dev/null || true

omarchy plugin validate "$PLUGIN"
quickshell ipc -p /usr/share/omarchy/shell call shell rescanPlugins
printf 'Synced Passist UI from %s\n' "$ROOT"
