import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui as Ui
import "ui" as PassistUi
import "ui/components"

// Compact icon-only Omarchy bar widget for Passist.
// Owns one persistent passist-client.mjs process, IPC commands, and optional corner Voice HUD.
Ui.BarWidget {
  id: root

  property var panelRef: null
  readonly property bool opened: !!(panelRef && panelRef.visible)
  readonly property bool barSessionLocked: !!(bar && bar.sessionLocked)

  property string clientState: "offline"
  property bool gatewayConnected: false
  property bool voiceReady: false
  property string voiceStateName: "idle"
  property string voiceError: ""
  property bool voiceMuted: true
  property bool pttActive: false
  property bool busy: false
  property bool speaking: false
  property real inputLevel: 0
  property real outputLevel: 0
  property bool voiceHudEnabled: false
  property var pendingPermission: null

  property int callSeq: 0
  property var pendingCalls: ({})
  property bool shuttingDown: false
  property string lastVoiceEventKey: ""

  readonly property url idleIconUrl: Qt.resolvedUrl("assets/robot-idle.svg")
  readonly property url activeIconUrl: Qt.resolvedUrl("assets/robot-active.svg")
  readonly property string projectRoot: {
    var envRoot = String(Quickshell.env("PASSIST_ROOT") || "").trim()
    if (envRoot.length > 0) return envRoot
    var fileRoot = String(rootPathFile.text || "").trim()
    if (fileRoot.length > 0) return fileRoot
    return Quickshell.env("HOME") + "/projects/passist"
  }

  implicitWidth: vertical ? barSize : Style.bar.iconSlot
  implicitHeight: vertical ? Style.bar.iconSlot : barSize

  Commons.WatchedFile {
    id: rootPathFile
    path: Qt.resolvedUrl("passist-root.txt")
  }

  function ensurePanel() {
    if (panelRef) return true
    panelRef = panelComponent.createObject(null, {})
    if (!panelRef) {
      console.warn("[Passist] Could not create AssistantPanel:", panelComponent.errorString())
      return false
    }
    panelRef.host = root
    panelRef.pendingPermission = root.pendingPermission
    panelRef.clientStatus(root.clientState)
    return true
  }

  function open() {
    if (!ensurePanel()) return
    panelRef.openPanel()
  }

  function close() {
    if (panelRef) panelRef.closePanel()
  }

  function toggle() {
    if (opened) close()
    else open()
  }

  function panelClosed() {
    // Keep lazy instance created once opened; hide without extra churn.
  }

  function setVoiceHudEnabled(enabled) {
    voiceHudEnabled = !!enabled
  }

  function syncSettingsSnapshot(settings) {
    if (!settings) return
    if (settings.voiceHud !== undefined) voiceHudEnabled = !!settings.voiceHud
  }

  function respondPermission(decision) {
    var perm = root.pendingPermission
    if (!perm || !perm.id) return
    root.pendingPermission = null
    if (panelRef) panelRef.pendingPermission = null
    clientCall({
      cmd: "permission_respond",
      permission_id: String(perm.id),
      decision: String(decision || "once"),
      source: String(perm.source || "client_tool")
    })
  }

  function triggerPress(button) {
    if (button === Qt.RightButton || button === Qt.MiddleButton) toggleVoice()
    else toggle()
  }

  function clientCall(cmd, callback) {
    if (cmd && cmd.cmd === "cancel") {
      busy = false
      speaking = false
    }
    var payload = Object.assign({}, cmd)
    var id = "c" + (++callSeq)
    payload.id = id
    if (callback) pendingCalls[id] = callback
    if (!clientProcess.running) clientProcess.running = true
    clientProcess.write(JSON.stringify(payload) + "\n")
    return id
  }

  function failPendingCalls(message) {
    var map = pendingCalls
    pendingCalls = ({})
    var keys = Object.keys(map)
    for (var i = 0; i < keys.length; i++) {
      var cb = map[keys[i]]
      if (typeof cb === "function") cb(null, message)
    }
  }

  function setVoiceMuted(muted) {
    voiceMuted = !!muted
    clientCall({ cmd: "mute", on: voiceMuted })
  }

  function toggleVoice() {
    if (!gatewayConnected) return "offline"
    setVoiceMuted(!voiceMuted)
    return voiceMuted ? "muted" : "listening"
  }

  function pttControl(action) {
    if (!gatewayConnected) return "offline"
    var mode = String(action || "toggle").toLowerCase()
    var nextActive = mode === "start" ? true : (mode === "stop" ? false : !pttActive)
    pttActive = nextActive
    voiceMuted = !nextActive
    clientCall({ cmd: "ptt", active: nextActive })
    return nextActive ? "listening" : "muted"
  }

  function computeVoiceState() {
    if (!gatewayConnected) return "offline"
    if (voiceStateName === "circuit_open" || voiceStateName === "unavailable") return "unavailable"
    return voiceMuted ? "muted" : "listening"
  }

  function consumeClientLine(raw) {
    var trimmed = String(raw || "").trim()
    if (!trimmed) return
    var msg
    try { msg = JSON.parse(trimmed) } catch { return }

    if (msg.kind === "voice_status") {
      gatewayConnected = !!msg.gatewayConnected
      voiceReady = !!msg.voiceReady
      voiceStateName = String(msg.voiceState || "idle")
      voiceError = String(msg.voiceError || "")
      if (msg.muted !== undefined) voiceMuted = !!msg.muted
      if (msg.pttActive !== undefined) pttActive = !!msg.pttActive
      if (!gatewayConnected) clientState = "offline"
      else if (voiceReady || voiceStateName === "circuit_open" || voiceStateName === "unavailable") clientState = "ready"
    } else if (msg.kind === "status") {
      var st = String(msg.state || "")
      if (st === "muted") {
        voiceMuted = true
        if (msg.silenceOutput !== false) speaking = false
      }
      else if (st === "unmuted") voiceMuted = false
      else if (st === "ptt") pttActive = !!msg.active
      else if (st === "audio_status") {
        if (msg.speaking !== undefined) speaking = !!msg.speaking
        if (msg.inputLevel !== undefined) inputLevel = Number(msg.inputLevel) || 0
        if (msg.outputLevel !== undefined) outputLevel = Number(msg.outputLevel) || 0
      } else if (st === "offline" || st === "connecting" || st === "connected" || st === "ready") {
        clientState = st
        gatewayConnected = st !== "offline"
        if (st === "offline") {
          busy = false
          speaking = false
        }
        if (st === "ready") {
          clientCall({ cmd: "get_settings", extended: true }, function(res) {
            if (res) root.syncSettingsSnapshot(res)
          })
        }
        if (panelRef) panelRef.clientStatus(st)
      }
    } else if (msg.kind === "permission") {
      if (msg.action === "requested" && msg.permission) {
        root.pendingPermission = msg.permission
        if (!opened) open()
        if (panelRef) panelRef.pendingPermission = msg.permission
      } else if (msg.action === "resolved") {
        if (root.pendingPermission && (!msg.id || String(root.pendingPermission.id) === String(msg.id))) {
          root.pendingPermission = null
          if (panelRef) panelRef.pendingPermission = null
        }
      }
    } else if (msg.kind === "voice" && msg.event) {
      var evStatus = String(msg.event.status || "")
      if (evStatus === "transcribed" || evStatus === "tool_running" || evStatus === "streaming") {
        busy = true
      } else if (evStatus === "tool_completed") {
        busy = false
      } else if (evStatus === "completed" || evStatus === "failed") {
        busy = false
        speaking = false
      }
      if (panelRef) panelRef.consumeVoiceEvent(JSON.stringify(msg.event))
    } else if (msg.kind === "result" && msg.id && pendingCalls[msg.id]) {
      var cb = pendingCalls[msg.id]
      delete pendingCalls[msg.id]
      if (typeof cb === "function") cb(msg.result || null, msg.error || "")
    } else if (msg.kind === "error" && msg.message) {
      var errText = String(msg.message)
      console.warn("[Passist] client:", errText)
      if (panelRef) panelRef.noticeText = errText
    }
  }

  readonly property string barTooltip: {
    if (!gatewayConnected) return "Passist: gateway offline"
    if (voiceStateName === "circuit_open" || voiceStateName === "unavailable") {
      return "Passist: " + (voiceError || "voice offline")
    }
    if (speaking) return "Passist: speaking"
    if (busy) return "Passist: thinking"
    if (!voiceMuted) return "Passist: listening (click for chat, right-click to mute)"
    return "Passist (click for chat, right-click for voice)"
  }

  Component {
    id: panelComponent
    PassistUi.AssistantPanel {}
  }

  VoiceHud {
    hostWidget: root
  }

  RobotFace {
    anchors.centerIn: parent
    active: root.voiceReady
    busy: root.busy
    speaking: root.speaking
    muted: root.voiceMuted
    voiceState: root.voiceStateName
    gatewayConnected: root.gatewayConnected
    inputLevel: root.inputLevel
    outputLevel: root.outputLevel
    idleIconSource: root.idleIconUrl
    activeIconSource: root.activeIconUrl
  }

  MouseArea {
    anchors.fill: parent
    hoverEnabled: true
    acceptedButtons: Qt.LeftButton | Qt.RightButton | Qt.MiddleButton
    cursorShape: Qt.PointingHandCursor
    onClicked: function(mouse) { root.triggerPress(mouse.button) }
    ToolTip.visible: containsMouse
    ToolTip.text: root.barTooltip
    ToolTip.delay: 450
  }

  Process {
    id: clientProcess
    running: true
    command: ["/usr/bin/env", "node", root.projectRoot + "/client/passist-client.mjs", "--start-muted"]
    stdinEnabled: true

    stdout: SplitParser {
      onRead: function(line) { root.consumeClientLine(line) }
    }

    onExited: function() {
      root.gatewayConnected = false
      root.voiceReady = false
      root.busy = false
      root.speaking = false
      root.clientState = "offline"
      root.failPendingCalls("Assistant client stopped")
      if (root.panelRef) root.panelRef.clientStatus("offline")
      if (!root.shuttingDown) restartTimer.restart()
    }
  }

  Timer {
    id: restartTimer
    interval: 2500
    onTriggered: {
      if (!root.shuttingDown && !clientProcess.running) clientProcess.running = true
    }
  }

  IpcHandler {
    target: "passist"
    function receiveTranscript(eventJson: string): string {
      if (root.panelRef) root.panelRef.consumeVoiceEvent(eventJson)
      return "ok"
    }
    function toggleVoice(): string { return root.toggleVoice() }
    function ptt(action: string): string { return root.pttControl(action) }
    function voiceState(): string { return root.computeVoiceState() }
    function ask(text: string): string {
      var clean = String(text || "").trim()
      if (!clean) return "empty"
      var sid = root.panelRef ? root.panelRef.sessionId : ""
      var payload = { cmd: "send_prompt", id: "ipc-" + Date.now(), text: clean }
      if (sid.length > 0) payload.session_id = sid
      root.clientCall(payload)
      return "ok"
    }
    function panel(action: string): string {
      var op = String(action || "toggle").toLowerCase()
      if (op === "open") root.open()
      else if (op === "close") root.close()
      else if (op === "state") return root.opened ? "open" : "closed"
      else root.toggle()
      return root.opened ? "open" : "closed"
    }
    function currentSessionId(): string {
      return root.panelRef ? root.panelRef.sessionId : ""
    }
  }

  Component.onDestruction: {
    shuttingDown = true
    if (clientProcess.running) {
      clientProcess.write(JSON.stringify({ cmd: "quit" }) + "\n")
    }
    if (panelRef) {
      panelRef.destroy()
      panelRef = null
    }
  }
}
