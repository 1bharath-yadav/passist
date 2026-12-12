# Passist on Omarchy

The Omarchy integration is a Quickshell plugin backed by one long-lived `passist-client.mjs` process.

## Component map

| File | Responsibility |
| --- | --- |
| `BarWidget.qml` | Robot bar widget, ticker, lazy panel, client process, IPC methods |
| `AssistantPanel.qml` | Window geometry, sessions, history, prompts, settings, cancellation |
| `components/ConversationView.qml` | Conversation rendering and scroll behavior |
| `components/HistoryView.qml` | Session list and selection |
| `components/PromptBox.qml` | Text entry, send/stop, keyboard handling |
| `components/SettingsView.qml` | Provider and agent choices |
| `components/Markdown.js` | Shared display/speech cleanup and rendering helpers |
| `sync.sh` | Deploys the complete QML/component/asset tree and validates it |

The compact panel is 420×240. Ctrl+O cycles compact, right-side vertical, and half-screen layouts. Ctrl+N starts a new chat, Ctrl+H toggles history, Ctrl+, toggles settings, Ctrl+K focuses the composer, and Ctrl+PageUp/PageDown cycles chat, history, and settings. Escape collapses the composer before closing the panel. History lists sessions rather than individual turns.

## Data flow

The bar starts `client/passist-client.mjs` with `--start-muted`. The client connects to `ws://127.0.0.1:3101/api/realtime`, owns the optional audio devices, and emits JSON-lines events to QML.

- Voice control uses `toggleVoice`, `voiceState`, and `receiveTranscript` IPC methods.
- The bar widget animates active listening only when the client connection is `ready`. If the gateway or client is offline or reconnecting, it indicates "Connecting…" and avoids deceptive listening animations.
- Panel requests use `send_prompt`, `cancel`, `sessions`, `history`, `get_settings`, and `set_settings` commands over the same client.
- When the gateway is unreachable or offline, the panel displays reconnection status and resumes automatically once `ready`.
- Request and session identity checks prevent late results from an older panel state from changing the current view.
- Completed turns are reconciled with the local session store rather than duplicated in QML.

## Hotkeys and speech

- **Super+H:** `~/.local/bin/passist-ctl toggle-voice`, which toggles microphone capture.
- **F9:** external OSTT press/release dictation and paste.
- **Super+Alt+H:** external OSTT agent dispatch through `bin/passist-dispatch.sh`, which calls `omarchy-shell passist ask`.
- **Speech output:** the existing `~/.local/bin/passist-speak` PTTS helper. It speaks the final answer once, not every streaming delta.

## Deploy and verify

```bash
cd ~/projects/passist
./omarchy-ui/sync.sh
omarchy plugin validate ~/.config/omarchy/plugins/omarchy-ai
omarchy plugin enable io.github.bharath.omarchy-ai --section right
omarchy restart shell
hyprctl configerrors
```

The source of truth is `omarchy-ui/`. Do not edit `~/.config/omarchy/plugins/omarchy-ai/` directly.
