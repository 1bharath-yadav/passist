import QtQuick
import QtQuick.Layouts
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "components"
import "components/SlashModel.js" as SlashModel
import "components/VoiceTurns.js" as VoiceTurns

// Passist FloatingWindow ("Passist"): compact 420x240 panel with Ctrl+O layout cycle,
// fuzzy /slash palette, inline permission banner, and Intelligence settings.
FloatingWindow {
  id: root

  title: "Passist"
  color: "transparent"
  visible: false

  property var host: null
  property string clientState: "offline"
  property var pendingPermission: null

  property string viewMode: "chat"        // "chat" | "sessions" | "settings"
  property var pendingTurn: null
  property bool busy: false
  property string streamStatus: "Thinking..."
  property string noticeText: ""
  property string activeRequestId: ""
  property string activeVoiceEventId: ""
  property string activeVoiceSessionId: ""
  property string voicePendingText: ""
  property string deferredVoiceEventText: ""
  property string lastVoiceEventKey: ""

  property string selectedSlashCmd: ""
  property var slashState: ({ active: false, stage: 0, items: [], activeCommand: null, filter: "" })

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

  readonly property bool slashOpen: viewMode === "chat" && !!slashState.active
  readonly property string voiceErrorText: {
    if (!host) return ""
    var vs = String(host.voiceStateName || "")
    if (vs === "circuit_open" || vs === "unavailable") {
      return String(host.voiceError || "Voice mode offline. Typed prompts run directly via text.")
    }
    return ""
  }
  readonly property string headerSubtitle: {
    if (host && host.voiceStateName === "circuit_open") return "voice offline"
    if (store.gatewaySettings && store.gatewaySettings.voiceModel) return String(store.gatewaySettings.voiceModel)
    if (store.turns && store.turns.length > 0) return String(store.turns[store.turns.length - 1].route || "")
    return ""
  }

  WindowLayout {
    id: geometry
    panel: root
    onCommitted: root.focusInputSoon()
  }

  ConversationStore {
    id: store
    panel: root
  }

  SessionController {
    id: sessionControl
    panel: root
    conversationStore: store
  }

  implicitWidth: geometry.compactWidth
  implicitHeight: geometry.compactHeight
  minimumSize: Qt.size(320, 180)
  maximumSize: Qt.size(1600, 1400)

  function setLayout(mode, view) {
    geometry.request(mode)
    if (view !== undefined) {
      viewMode = view
      refreshSlash("")
      if (view === "sessions") store.refreshSessions()
      if (view === "settings") {
        store.loadSettings()
        store.refreshProbe()
      }
    }
    if (root.visible && geometry.layoutMode === geometry.shownMode) geometry.commit()
  }

  function focusInputSoon() { focusTimer.restart() }

  function openPanel() {
    if (!root.visible) {
      root.visible = true
      store.loadSettings()
      store.refreshProbe()
    }
    sessionControl.onOpen()
    geometry.commit()
    focusInputSoon()
  }

  function summon() {
    if (!root.visible) { openPanel(); return }
    root.requestActivate()
    focusInputSoon()
  }

  function closePanel() {
    slashState = ({ active: false, stage: 0, items: [], activeCommand: null, filter: "" })
    selectedSlashCmd = ""
    root.visible = false
    if (host && typeof host.panelClosed === "function") host.panelClosed()
  }

  function cycleLayout() { setLayout((geometry.layoutMode + 1) % 3) }
  function focusComposer() { viewMode = "chat"; focusInputSoon() }

  function handleEscape() {
    if (slashOpen) {
      if (slashState.stage === 2) stepBackSlash()
      else promptBox.clear()
    } else if (viewMode !== "chat") {
      viewMode = "chat"
      focusInputSoon()
    } else {
      closePanel()
    }
  }

  function toggleView(name, loader) {
    if (viewMode === name) {
      viewMode = "chat"
      focusInputSoon()
    } else {
      if (layoutMode === 0) setLayout(1, name)
      else {
        viewMode = name
        if (loader) loader()
      }
    }
  }

  function toggleHistory() { toggleView("sessions", function() { store.refreshSessions() }) }
  function toggleSettings() {
    toggleView("settings", function() {
      store.loadSettings()
      store.refreshProbe()
    })
  }

  function hostCall(cmd, callback) {
    if (host && typeof host.clientCall === "function") host.clientCall(cmd, callback)
    else if (callback) callback(null, "Client unavailable")
  }

  function clientStatus(state) {
    clientState = String(state || "offline")
    if (clientState === "ready") {
      if (!activeSessionInitialized) sessionControl.load()
      else {
        store.refreshHistory()
        store.loadSettings()
      }
    }
  }

  function syncFromSettings(settings) {
    if (host && settings && typeof host.syncSettingsSnapshot === "function") {
      host.syncSettingsSnapshot(settings)
    }
    refreshSlash(promptBox.text)
  }

  function resetConversation(keepDeferredVoice) { sessionControl.reset(keepDeferredVoice) }

  function newSession() {
    if (busy) return
    sessionId = "session-" + Date.now()
    activeSessionInitialized = true
    store.saveActiveSession()
    resetConversation(false)
    viewMode = "chat"
    store.refreshSessions()
    focusInputSoon()
  }

  function openSession(id, keepLayout) {
    if (!id || id === sessionId) { viewMode = "chat"; return }
    sessionId = id
    activeSessionInitialized = true
    store.saveActiveSession()
    resetConversation(false)
    store.refreshHistory()
    viewMode = "chat"
    focusInputSoon()
  }

  function applyPatch(patch) {
    for (var key in patch) root[key] = patch[key]
  }

  function voiceState() {
    return {
      sessionId: sessionId,
      activeEventId: activeVoiceEventId,
      pending: pendingTurn,
      pendingText: voicePendingText
    }
  }

  function consumeVoiceEvent(raw) {
    var rawStr = typeof raw === "string" ? raw : JSON.stringify(raw || ({}))
    if (!activeSessionInitialized) {
      deferredVoiceEventText = rawStr
      return
    }
    var event = VoiceTurns.parseEvent(rawStr)
    if (!event) return
    if (event.status === "transcribed" && event.session_id !== sessionId) {
      deferredVoiceEventText = rawStr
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
    if (step.scroll && visible) convoView.scrollToBottom()
  }

  function refreshSlash(text) {
    var clean = String(text || "")
    if (clean.replace(/^\s+/, "").charAt(0) !== "/") selectedSlashCmd = ""
    slashState = SlashModel.querySlash(clean, selectedSlashCmd, store.gatewaySettings, store.envProbe)
  }

  function stepBackSlash() {
    selectedSlashCmd = ""
    promptBox.setTextAndFocus("/")
    refreshSlash("/")
  }

  function handleSlashCommandSelected(cmd) {
    if (!cmd) return
    if (cmd.options && cmd.options.length > 0) {
      selectedSlashCmd = cmd.id
      promptBox.setTextAndFocus("/" + cmd.id + " ")
      refreshSlash("/" + cmd.id + " ")
      return
    }
    selectedSlashCmd = ""
    promptBox.clear()
    refreshSlash("")
    if (cmd.id === "new") newSession()
    else if (cmd.id === "history") toggleHistory()
    else if (cmd.id === "settings") toggleSettings()
    else if (cmd.id === "doctor") runDoctorInline()
    else if (cmd.id === "restart") store.applyAndRestart({})
    else if (cmd.id === "clear") {
      turns = []
      pendingTurn = null
      noticeText = ""
    }
  }

  function handleSlashOptionSelected(cmd, opt) {
    selectedSlashCmd = ""
    promptBox.clear()
    refreshSlash("")
    var action = cmd ? SlashModel.buildOptionPatch(cmd.id, opt) : null
    if (!action) return
    if (action.apply) {
      store.applyAndRestart(action.changes)
    } else if (action.hudEnabled !== undefined) {
      if (host && typeof host.setVoiceHudEnabled === "function") host.setVoiceHudEnabled(action.hudEnabled)
      hostCall({ cmd: "set_settings", voiceHud: action.hudEnabled }, function() { store.loadSettings() })
    }
  }

  function runDoctorInline() {
    hostCall({ cmd: "probe" }, function(probe, err) {
      if (err) {
        noticeText = err
        return
      }
      store.envProbe = probe || ({})
      turns = turns.concat([{
        id: "doctor-" + Date.now(),
        user: "/doctor",
        assistant: SlashModel.formatDoctorMarkdown(probe),
        route: "doctor",
        model: "",
        tool_calls: []
      }])
      convoView.scrollToBottom()
    })
  }

  function sendPrompt(raw) {
    var clean = String(raw || "").trim()
    if (!clean || busy) return
    if (clean.charAt(0) === "/") {
      refreshSlash(clean)
      if (slashState.active && slashState.items.length > 0) {
        if (slashState.stage === 1) handleSlashCommandSelected(slashState.items[0])
        else handleSlashOptionSelected(slashState.activeCommand, slashState.items[0])
      }
      return
    }
    var reqId = "req-" + Date.now()
    activeRequestId = reqId
    busy = true
    noticeText = ""
    streamStatus = "Thinking..."
    pendingTurn = { id: reqId, user: clean, assistant: "", tool_calls: [], route: "", model: "" }
    promptBox.clear()
    hostCall({ cmd: "send_prompt", id: reqId, session_id: sessionId, text: clean }, function(res, err) {
      if (activeRequestId !== reqId) return
      if (err && err.length > 0) {
        busy = false
        pendingTurn = null
        activeRequestId = ""
        noticeText = err
      } else if (res && res.reply) {
        busy = false
        pendingTurn = null
        activeRequestId = ""
        store.refreshHistory()
      }
    })
  }

  function cancelRequest(showNotice) {
    if (activeRequestId.length > 0 || (showNotice !== false && (busy || activeVoiceEventId.length > 0))) {
      hostCall({ cmd: "cancel", id: activeRequestId, session_id: sessionId })
    }
    busy = false
    pendingTurn = null
    activeRequestId = ""
    activeVoiceEventId = ""
    activeVoiceSessionId = ""
    voicePendingText = ""
    streamStatus = ""
    if (showNotice) noticeText = "Cancelled."
  }

  Timer {
    id: focusTimer
    interval: 40
    onTriggered: {
      if (root.visible && root.viewMode === "chat") promptBox.focusInput()
    }
  }

  Shortcut { sequences: ["Ctrl+O"]; onActivated: root.cycleLayout() }
  Shortcut { sequences: ["Ctrl+L"]; onActivated: root.focusComposer() }
  Shortcut { sequences: ["Escape"]; onActivated: root.handleEscape() }

  Rectangle {
    id: frame
    anchors.fill: parent
    radius: Style.cornerRadius > 0 ? Style.cornerRadius : 12
    color: Commons.Color.popups.background
    border.width: 1
    border.color: Util.alpha(Commons.Color.popups.text, 0.16)

    ColumnLayout {
      anchors.fill: parent
      anchors.margins: Style.space(10)
      spacing: Style.space(8)

      PanelHeader {
        Layout.fillWidth: true
        viewMode: root.viewMode
        busy: root.busy
        subtitle: root.headerSubtitle
        onNewConversation: root.newSession()
        onHistoryToggled: root.toggleHistory()
        onSettingsToggled: root.toggleSettings()
        onCloseRequested: root.closePanel()
      }

      Text {
        visible: root.noticeText.length > 0
        Layout.fillWidth: true
        text: root.noticeText
        color: Commons.Color.urgent
        font.family: Style.font.family
        font.pixelSize: 11
        wrapMode: Text.Wrap
      }

      Item {
        Layout.fillWidth: true
        Layout.fillHeight: true

        ConversationView {
          id: convoView
          anchors.fill: parent
          visible: root.viewMode === "chat"
          items: root.turns
          pendingTurn: root.pendingTurn
          busy: root.busy
          statusText: root.streamStatus
          voiceError: root.voiceErrorText
        }

        HistoryView {
          anchors.fill: parent
          visible: root.viewMode === "sessions"
          items: root.sessions
          activeSessionId: root.sessionId
          onConversationSelected: function(sid) { root.openSession(sid, false) }
          onSearchChanged: function(q) { store.refreshSessions(q) }
        }

        SettingsView {
          anchors.fill: parent
          visible: root.viewMode === "settings"
          settings: root.gatewaySettings
          envProbe: store.envProbe
          applying: store.applyPending
          statusNote: store.settingsNote
          onApplyRequested: function(changes) { store.applyAndRestart(changes) }
        }

        SlashPalette {
          id: slashPopup
          anchors.left: parent.left
          anchors.right: parent.right
          anchors.bottom: parent.bottom
          open: root.slashOpen
          stage: root.slashState.stage || 1
          activeCommand: root.slashState.activeCommand || null
          items: root.slashState.items || []
          onCommandSelected: function(cmd) { root.handleSlashCommandSelected(cmd) }
          onOptionSelected: function(cmd, opt) { root.handleSlashOptionSelected(cmd, opt) }
          onStepBack: root.stepBackSlash()
          onCloseRequested: {
            root.selectedSlashCmd = ""
            promptBox.clear()
            root.refreshSlash("")
          }
        }
      }

      PermissionBanner {
        Layout.fillWidth: true
        permission: root.pendingPermission
        onResponded: function(decision) {
          if (root.host && typeof root.host.respondPermission === "function") {
            root.host.respondPermission(decision)
          }
        }
      }

      PromptBox {
        id: promptBox
        visible: root.viewMode === "chat"
        Layout.fillWidth: true
        compact: root.layoutMode === 0
        busy: root.busy
        slashOpen: root.slashOpen
        slashKeyHandler: function(ev) { return slashPopup.handleKey(ev) }
        sendIconSource: Qt.resolvedUrl("../assets/icons/send.svg")
        stopIconSource: Qt.resolvedUrl("../assets/icons/close.svg")
        onTextEdited: function(val) { root.refreshSlash(val) }
        onSubmitted: function(val) { root.sendPrompt(val) }
        onCancelRequested: root.cancelRequest(true)
      }
    }
  }
}
