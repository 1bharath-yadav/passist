# Passist Omarchy UI

Source of truth: ~/projects/passist/omarchy-ui/  
Installed plugin: ~/.config/omarchy/plugins/omarchy-ai/

The Omarchy interface is a Quickshell bar widget plus a compact floating panel. The Node gateway and Passist client own realtime voice, persistence, and transport; QML owns presentation and local window state.

## Components

- BarWidget.qml: original robot SVG, smooth width changes, persistent response preview and hover-only one-pass marquee.
- AssistantPanel.qml: window geometry, route/history requests, cancellation, routing preference, and local ptts speech handoff.
- components/ConversationView.qml: scroll-preserving transcript and jump-to-latest action.
- components/UserMessage.qml and components/AssistantMessage.qml: reusable message layout; compact provider/model icons replace raw metadata lines.
- components/HistoryView.qml: one card per conversation session.
- components/PromptBox.qml: send/stop, Enter-to-send, Shift+Enter for newlines and keyboard shortcuts.
- components/SettingsView.qml: readable routing-mode cards with local provider icons.
- components/ActionButton.qml: shared header action sizing, hover/active styling and tooltips.
- components/Markdown.js: shared Markdown renderer.
- assets/: original robot, provider SVGs and action icons.

## Interactions

- Click the robot to toggle the panel.
- The initial panel opens compact, without a prompt box.
- History lists sessions; selecting one opens that session's conversation.
- The header plus button starts a fresh session without deleting earlier history.
- Inter-turn rules and trailing Skipped: / Risk: internal footers are hidden in the rendered chat and speech.
- Send uses a circular up-arrow button and changes to a stop control while a request is active.
- The header arrow expands or collapses the composer.
- Ctrl+O toggles half-screen width while the panel is focused.
- Ctrl+N starts a new chat; Ctrl+H toggles history; Ctrl+, toggles settings.
- Ctrl+K opens the composer; Ctrl+PageUp/PageDown cycles chat, history, and settings.
- Escape hides the composer first, then closes the panel.
- The bar keeps a response preview; it scrolls one pass only while hovered.

F9 remains external OSTT dictation. Super+H toggles Passist microphone capture
through `passist-ctl` and Quickshell IPC; Super+Alt+H is the OSTT agent flow.
Responses use the existing `~/.local/bin/passist-speak` helper (ptts to
temporary WAV, then pw-play), not Passist's disabled HTTP TTS endpoint.

## Deployment

    ./sync.sh
    omarchy plugin enable io.github.bharath.omarchy-ai --section right
    omarchy restart shell
    hyprctl configerrors

For end-to-end architecture, API routes, local dictation dispatch and provider-icon attribution, see ../docs/OMARCHY-UI.md.

## Streaming

The composer sends a `send_prompt` command to the shared `passist-client.mjs` process. Gateway text deltas update the pending assistant message and bar preview live; the final response is reconciled with saved history, and PTTS speaks the final text once. OSTT dispatch uses the `omarchy-shell passist ask` IPC method. See [`../docs/OMARCHY-UI.md`](../docs/OMARCHY-UI.md) for the event flow and provider limits.
