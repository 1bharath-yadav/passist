# Passist on Omarchy

The Omarchy desktop UI (`omarchy-ui/`) provides a clean icon-only bar widget,
an optional click-through corner Voice HUD, a compact `420x240` floating panel,
a fuzzy two-stage `/slash` palette, and **Intelligence** settings powered by `qs.Ui`.

## Component map

- `BarWidget.qml`: Compact `Style.bar.iconSlot` widget using `RobotFace.qml` tinted
  with `Commons.Color` theme tokens. Left-click toggles the panel; right/middle-click
  toggles voice. Owns the single `passist-client.mjs --start-muted` subprocess and
  reads `passist-root.txt` (`PASSIST_ROOT` overrides). Lazily creates `AssistantPanel`.
- `components/VoiceHud.qml` + `HaloEffect.qml` + `Mist.qml`: Click-through (`Region {}`),
  non-focusable, lock-safe (`!hostWidget.barSessionLocked`) bottom-right status pill
  shown when enabled in Settings and voice is active or reconnecting.
- `AssistantPanel.qml`: Floating window (`title: "Passist"`) preserving `420x240`
  compact geometry and `WindowLayout.qml` (`Ctrl+O` compact / tall / wide cycle).
  `Escape` steps back or closes `/slash`, returns from subviews, or closes the panel.
- `components/PanelHeader.qml`: Chat title + New chat, History, Intelligence Settings,
  and Close buttons.
- `components/ConversationView.qml`: Clean message list + `ToolCallCard.qml`
  (expandable args/output without status dots or tier clutter) + offline voice notice
  banner when fallback text mode is active.
- `components/PermissionBanner.qml`: Inline confirmation banner above `PromptBox.qml`
  offering `Allow once`, `Always allow`, and `Deny` for gated tools.
- `components/PromptBox.qml` + `SlashPalette.qml` + `SlashModel.js`: Input box and
  send/stop button only, paired with fuzzy `/slash` command & option selection:
  `/voice`, `/model`, `/agent`, `/mode`, `/tools`, `/hud`, `/new`, `/history`,
  `/settings`, `/doctor`, `/restart`, `/clear`.
- `components/HistoryView.qml`: Searchable saved conversation list.
- `components/SettingsView.qml`: **Intelligence** settings (`Gemini Live`, `Voice model`,
  `Desktop tools`, `Backend agent`, `Permissions`, `Voice HUD overlay`) and bottom
  **`Apply & Restart`** button.

## Keybindings & IPC

- `Super+H`: `passist-ctl toggle-voice` (toggle microphone listening/muted)
- `Super+Alt+H`: `passist-ctl ptt [start|stop|toggle]` (Push-to-Talk) or `passist-dispatch.sh`
- `passist-ctl panel [open|close|toggle|state]`
- Inside `AssistantPanel`: `Ctrl+O` cycles window geometry, `Ctrl+L` focuses composer, `Escape` steps back / closes.

## Deploy and verify

```bash
./omarchy-ui/sync.sh
omarchy plugin validate ~/.config/omarchy/plugins/omarchy-ai
```
