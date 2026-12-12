pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "components" as Components
import "components/VoiceTurns.js" as VoiceTurns

// Passist assistant window. A FloatingWindow (title "Passist") that Hyprland
// moves/resizes between three layouts:
//   0 = mini (420x240, message box hidden)
//   1 = right-side vertical (420 x screen height)
//   2 = half-screen (50% width x screen height)
FloatingWindow {
  id: root
  title: "Passist"
  color: Commons.Color.popups.background
  visible: false

  signal responseTicker(string text)

  // ── State ──────────────────────────────────────────────────────────────

  // The BarWidget that owns the single passist-client process. Every request
  // (prompts, history, sessions, settings) goes through it.
  property var host: null
  property string clientState: "offline"

  // Layout
  // What the UI actually draws. This lags the requested state until the
  // window reaches its new size, so content never lays out in a stale window.
  property string viewMode: "chat"        // "chat" | "sessions" | "settings"

  // Conversation
  property var pendingTurn: null
  property bool busy: false
  property string streamStatus: "Thinking…"
  property string noticeText: ""

  // Request / voice bookkeeping
  property string activeRequestId: ""     // set only while a typed prompt is in flight
  property string activeVoiceEventId: ""
  property string activeVoiceSessionId: ""
  property string voicePendingText: ""
  property string deferredVoiceEventText: ""
  property string lastVoiceEventKey: ""

  // Conversation data lives in ConversationStore; these keep the panel's names.
  property alias layoutMode: geometry.layoutMode
  property alias shownMode: geometry.shownMode
  property alias sessionId: store.sessionId
  property alias activeSessionInitialized: store.activeSessionInitialized
  property alias turns: store.turns
  property alias sessions: store.sessions
  property alias historyRequestSequence: store.historyRequestSequence
  property alias lastHistorySignature: store.lastHistorySignature
  property alias gatewaySettings: store.gatewaySettings
  property alias restartRequired: store.restartRequired

  Components.ConversationStore {
    id: store
    panel: root
  }

  Components.SessionController {
    id: sessionControl
    panel: root
    conversationStore: store
  }

  // ── Geometry ───────────────────────────────────────────────────────────

  Components.WindowLayout {
    id: geometry
    panel: root
    onCommitted: root.focusInputSoon()
  }

  implicitWidth: geometry.compactWidth
  implicitHeight: geometry.compactHeight
  minimumSize: Qt.size(geometry.compactWidth, 220)

  // Single entry point for layout changes.
  function setLayout(mode, view) {
    if (view) viewMode = view
    geometry.request(mode)
  }

  onWidthChanged: geometry.checkSettled()
  onHeightChanged: geometry.checkSettled()

  function focusInputSoon() {
    Qt.callLater(function() {
      if (root.shownMode !== 0 && root.viewMode === "chat") composerBox.focusInput()
      else panelRoot.forceActiveFocus()
    })
  }

  // ── Panel lifecycle ────────────────────────────────────────────────────

  function openPanel() {
    geometry.reset()
    viewMode = "chat"
    noticeText = ""
    visible = true
    openTimer.restart()
    sessionControl.onOpen()
  }

  // Already open, but not where the user is looking (another workspace): bring it here.
  function summon() {
    var workspace = Hyprland.focusedWorkspace
    if (workspace)
      Hyprland.dispatch('hl.dsp.window.move({ workspace = "' + workspace.name + '", window = "title:Passist" })')
    focusTimer.restart()
  }

  function closePanel() {
    cancelRequest(false)
    visible = false
    geometry.reset()
    viewMode = "chat"
  }

  function cycleLayout() {
    var next = (layoutMode + 1) % 3
    setLayout(next, "chat")
    focusInputSoon()
  }

  function focusComposer() {
    setLayout(layoutMode === 0 ? 1 : layoutMode, "chat")
    focusInputSoon()
  }

  // Esc closes the whole window immediately when in chat, or returns to chat from other views.
  function handleEscape() {
    if (viewMode !== "chat") {
      viewMode = "chat"
      store.refreshHistory()
      focusInputSoon()
    } else {
      closePanel()
    }
  }

  function toggleView(name, loader) {
    if (viewMode === name) {
      viewMode = "chat"
      store.refreshHistory()
    } else {
      setLayout(layoutMode, name)
      loader()
    }
  }

  function toggleHistory() { toggleView("sessions", store.refreshSessions) }
  function toggleSettings() { toggleView("settings", store.loadSettings) }

  // ── Host / client ──────────────────────────────────────────────────────

  // Sends one command to the client process through the bar widget. The
  // callback receives (result, error); with no host it reports an error.
  function hostCall(cmd, callback) {
    if (!host) {
      if (callback) callback(null, "The assistant client is not available.")
      return false
    }
    return host.clientCall(cmd, callback)
  }

  // Connection state from the client: "queued" while a typed message waits for
  // the voice session, "ready" once connected, "offline" if the client stopped.
  function clientStatus(state) {
    clientState = String(state || "")
    if (clientState === "queued") {
      noticeText = "Connecting to the assistant. Your message will be sent when it is ready."
    } else if (clientState === "ready") {
      if (noticeText.indexOf("Connecting to the assistant") === 0
          || noticeText.indexOf("The assistant is not reachable") === 0
          || noticeText.indexOf("The assistant gateway is offline") === 0)
        noticeText = ""
      if (visible && activeSessionInitialized && viewMode === "chat") store.refreshHistory()
    } else if (clientState === "offline" || clientState === "unavailable" || clientState === "disconnected") {
      noticeText = "The assistant gateway is offline. Reconnecting…"
    }
  }

  // ── Sessions ───────────────────────────────────────────────────────────

  function resetConversation(keepDeferredVoice) { sessionControl.reset(keepDeferredVoice) }

  function newSession() {
    resetConversation(false)
    sessionId = "passist-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7)
    activeSessionInitialized = true
    store.saveActiveSession()
    noticeText = ""
    // Keep the current size so Ctrl+N doesn't shrink and regrow the window;
    // from mini, open the composer so you can type straight away.
    setLayout(layoutMode === 0 ? 1 : layoutMode, "chat")
    store.refreshHistory()
    Qt.callLater(function() {
      conversationView.scrollToLatest()
      composerBox.focusInput()
    })
  }

  // keepLayout: stay at the current size (used when cycling conversations).
  function openSession(id, keepLayout) {
    resetConversation(false)
    sessionId = String(id || "voice-default")
    activeSessionInitialized = true
    store.saveActiveSession()
    noticeText = ""
    if (keepLayout) setLayout(layoutMode, "chat")
    else setLayout(0, "chat")
    store.refreshHistory()
    Qt.callLater(function() { conversationView.prepareForNewTurn() })
  }

  // ── Voice / streaming events ───────────────────────────────────────────

  function applyPatch(patch) {
    for (var key in patch) root[key] = patch[key]
  }

  function voiceState() {
    return {
      sessionId: sessionId, activeEventId: activeVoiceEventId,
      pending: pendingTurn, pendingText: voicePendingText
    }
  }

  // Events come from the client as {id, status, session_id, ...}. The reducer
  // lives in components/VoiceTurns.js (unit-tested); this only applies its result.
  function consumeVoiceEvent(raw) {
    if (!activeSessionInitialized) {
      deferredVoiceEventText = String(raw || "")
      return
    }
    var event = VoiceTurns.parseEvent(raw)
    if (!event) return
    if (event.status === "transcribed" && event.session_id !== sessionId) {
      deferredVoiceEventText = String(raw || "")
      return
    }
    var key = VoiceTurns.eventKey(event)
    if (key === lastVoiceEventKey) return
    lastVoiceEventKey = key

    if (event.status === "completed" || event.status === "failed") {
      var typedTurn = activeRequestId.length > 0
      var outcome = VoiceTurns.finish(voiceState(), event, turns, typedTurn)
      if (!outcome) return
      applyPatch(outcome.patch)
      if (outcome.turns) turns = outcome.turns
      if (outcome.refresh) {
        lastHistorySignature = ""
        store.refreshHistory()
      }
      return
    }

    var step = VoiceTurns.advance(voiceState(), event)
    if (!step) return
    applyPatch(step.patch)
    if (step.ticker) responseTicker(step.ticker)
    if (step.scroll && visible) conversationView.prepareForNewTurn()
  }

  // ── Prompts ────────────────────────────────────────────────────────────

  function sendPrompt(raw) {
    var value = String(raw || "").trim()
    if (!value || busy) return

    composerBox.clear()
    viewMode = "chat"
    noticeText = ""
    busy = true
    activeRequestId = "passist-" + Date.now().toString(36)
    pendingTurn = ({ user: value, assistant: "" })
    streamStatus = "Thinking…"
    conversationView.prepareForNewTurn()

    // The client answers through the same event stream spoken turns use
    // (consumeVoiceEvent); this callback only handles a message it could not take.
    var requestId = activeRequestId
    hostCall({ cmd: "send_prompt", text: value, session_id: sessionId }, function(result, error) {
      if (error.length === 0 || root.activeRequestId !== requestId) return
      root.busy = false
      root.pendingTurn = null
      root.streamStatus = ""
      root.activeRequestId = ""
      root.activeVoiceEventId = ""
      root.activeVoiceSessionId = ""
      root.voicePendingText = ""
      root.noticeText = error
    })
  }

  // showNotice=false is used when closing/switching: that only cancels a prompt
  // typed here, a spoken turn keeps running. The stop button cancels either.
  function cancelRequest(showNotice) {
    var explicit = showNotice !== false
    if (activeRequestId.length === 0 && !(explicit && busy)) return

    hostCall({ cmd: "cancel" })
    activeRequestId = ""
    busy = false
    pendingTurn = null
    streamStatus = ""
    activeVoiceEventId = ""
    activeVoiceSessionId = ""
    voicePendingText = ""
    if (explicit) noticeText = "Response cancelled."
  }

  function copyLastResponse() {
    for (var i = turns.length - 1; i >= 0; i--) {
      var text = String((turns[i] || {}).assistant || "")
      if (text.length > 0) {
        Quickshell.clipboardText = text
        noticeText = "Copied last response."
        noticeTimer.restart()
        return
      }
    }
  }

  // ── Helpers (persistence, timers) ──────────────────────────────────────

  // Once the window exists, put it at its mini position and focus it.
  Timer {
    id: openTimer
    interval: 100
    onTriggered: {
      if (!root.visible) return
      geometry.applyGeometry()
      focusTimer.restart()
      Qt.callLater(function() { conversationView.prepareForNewTurn() })
    }
  }

  Timer {
    id: focusTimer
    interval: 140
    onTriggered: {
      if (!root.visible) return
      Hyprland.dispatch('hl.dsp.focus({ window = "title:Passist" })')
      panelRoot.forceActiveFocus()
    }
  }

  Timer {
    id: noticeTimer
    interval: 1800
    onTriggered: {
      if (root.noticeText === "Copied last response.") root.noticeText = ""
    }
  }

  // Keeps the visible page fresh.
  Timer {
    interval: 5000
    repeat: true
    running: root.visible
    onTriggered: {
      if (root.viewMode === "sessions") store.refreshSessions()
      else store.refreshHistory()
    }
  }

  // ── UI ─────────────────────────────────────────────────────────────────

  Rectangle {
    anchors.fill: parent
    radius: 16
    color: Commons.Color.popups.background
    border.width: 1
    border.color: Commons.Color.popups.border

    // Window-wide shortcuts: they work whichever child has focus.
    Shortcut { sequence: "Ctrl+O"; onActivated: root.cycleLayout() }
    Shortcut { sequence: "Ctrl+N"; onActivated: root.newSession() }
    Shortcut { sequence: "Ctrl+L"; onActivated: root.focusComposer() }
    Shortcut { sequence: "Ctrl+H"; onActivated: root.toggleHistory() }
    Shortcut { sequence: "Ctrl+,"; onActivated: root.toggleSettings() }
    Shortcut { sequence: "Ctrl+]"; onActivated: store.cycleSession(1) }
    Shortcut { sequence: "Ctrl+["; onActivated: store.cycleSession(-1) }
    Shortcut { sequence: "Ctrl+."; onActivated: root.cancelRequest(true) }
    Shortcut { sequence: "Ctrl+Shift+C"; onActivated: root.copyLastResponse() }
    Shortcut { sequence: "Ctrl+End"; onActivated: conversationView.scrollToLatest() }
    Shortcut { sequence: "Ctrl+W"; onActivated: root.closePanel() }

    ColumnLayout {
      id: panelRoot
      anchors.fill: parent
      anchors.margins: Style.space(9)
      spacing: root.shownMode === 0 ? 0 : Style.space(6)
      focus: true

      Keys.onPressed: function(event) {
        if (event.key === Qt.Key_Escape) {
          root.handleEscape()
          event.accepted = true
        }
      }

      // Header (hidden in mini mode)
      Components.PanelHeader {
        visible: root.shownMode !== 0
        Layout.fillWidth: true
        Layout.preferredHeight: visible ? Style.space(31) : 0
        viewMode: root.viewMode
        busy: root.busy
        onNewConversation: root.newSession()
        onHistoryToggled: root.toggleHistory()
        onSettingsToggled: root.toggleSettings()
        onCloseRequested: root.closePanel()
      }

      // Pages: exactly one is visible.
      Item {
        Layout.fillWidth: true
        Layout.fillHeight: true

        Components.ConversationView {
          id: conversationView
          anchors.fill: parent
          visible: root.viewMode === "chat"
          items: root.turns
          pendingTurn: root.pendingTurn
          busy: root.busy
          statusText: root.streamStatus
        }

        Components.HistoryView {
          anchors.fill: parent
          visible: root.viewMode === "sessions"
          items: root.sessions
          onConversationSelected: function(id) { root.openSession(id, false) }
        }

        Components.SettingsView {
          anchors.fill: parent
          visible: root.viewMode === "settings"
          settings: root.gatewaySettings
          restartRequired: root.restartRequired
          onAgentSelected: function(value) { store.saveSetting("agent", value) }
          onProviderSelected: function(value) { store.saveSetting("provider", value) }
        }
      }

      // Notice line
      Text {
        Layout.fillWidth: true
        visible: root.noticeText.length > 0
        text: root.noticeText
        color: Commons.Color.urgent
        font.family: Style.font.family
        font.pixelSize: 11
        wrapMode: Text.Wrap
        maximumLineCount: 2
        elide: Text.ElideRight
      }

      // Message box (only for long bar chat and half page expanded chat)
      Components.PromptBox {
        id: composerBox
        visible: root.shownMode !== 0 && root.viewMode === "chat"
        Layout.fillWidth: true
        Layout.preferredHeight: visible ? implicitHeight : 0
        Layout.minimumHeight: visible ? implicitHeight : 0
        busy: root.busy
        onSendRequested: function(value) { root.sendPrompt(value) }
        onCancelRequested: root.cancelRequest(true)
        onDismissRequested: root.handleEscape()
        onWidthToggleRequested: root.cycleLayout()
      }
    }
  }

  Component.onCompleted: sessionControl.load()
}
