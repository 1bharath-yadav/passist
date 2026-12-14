# Passist Omarchy UI

Clean Quickshell bar widget, corner Voice HUD, and floating panel under `omarchy-ui/`.

## Components

- `BarWidget.qml`: Minimal `Style.bar.iconSlot` bar button driving one `passist-client.mjs --start-muted`
  process and IPC target `passist` (`toggleVoice`, `ptt`, `voiceState`, `ask`, `panel`).
- `AssistantPanel.qml`: `FloatingWindow` (`title: "Passist"`) maintaining `420x240`
  compact geometry and `Ctrl+O` layout cycle.
- `components/VoiceHud.qml`, `HaloEffect.qml`, `Mist.qml`: Optional lock-safe,
  click-through corner indicator controlled via `voiceHud`.
- `components/SlashModel.js`, `SlashPalette.qml`, `PromptBox.qml`: Minimal prompt
  input + send/stop button with fuzzy two-stage `/slash` command completion.
- `components/SettingsView.qml`: `qs.Ui` Intelligence settings (`Gemini Live`,
  `Voice model`, `Desktop tools`, `Backend agent`, `Permissions`, `Voice HUD overlay`)
  with atomic **`Apply & Restart`**.
- `components/PermissionBanner.qml`: Inline approval banner (`Allow once`, `Always allow`, `Deny`).

## Interactions

- Left-click bar icon: toggle panel. Right/middle-click: toggle voice.
- `Ctrl+O` cycles compact / right column / half-screen panel size; `Ctrl+L` focuses input; `Escape` steps back or closes.

## Deployment

Run `./omarchy-ui/sync.sh` after editing QML/JS files. It installs files into
`~/.config/omarchy/plugins/omarchy-ai/`, writes `passist-root.txt` cleanly without
mutating QML source, validates the plugin, and reloads `omarchy-shell`.
