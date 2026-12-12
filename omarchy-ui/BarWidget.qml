pragma ComponentBehavior: Bound
import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import qs.Commons
import qs.Ui
import "ui" as PassistUi
import "ui/components" as PassistComponents
import "ui/components/Markdown.js" as Markdown

BarWidget {
  id: root
  moduleName: "io.github.bharath.omarchy-ai"

  property var panelRef: null
  readonly property bool opened: !!(panelRef && panelRef.visible)
  property string tickerText: ""
  property string lastVoiceEventKey: ""
  property bool liveActive: false
  // One passist-client process serves the bar, the panel and the voice session.
  // Typed text and speech share its single gateway connection.
  property string clientState: "offline"
  property int callSeq: 0
  property var pendingCalls: ({})
  property bool shuttingDown: false
  property bool voiceMuted: true // the client starts muted; the hotkey opens the mic
  readonly property string projectRoot: Quickshell.env("PASSIST_ROOT") || (Quickshell.env("HOME") + "/projects/passist")
  readonly property bool tickerActive: tickerText.length > 0
  readonly property int iconHeight: Math.min(26, Math.max(22, barSize - Style.space(1)))
  readonly property int iconWidth: Math.round(iconHeight * (190.0 / 160.0))

  implicitWidth: vertical
    ? Style.bar.iconSlot
    : Style.space(tickerActive ? 250 : 42)
  implicitHeight: barSize

  Behavior on implicitWidth {
    NumberAnimation {
      duration: 180
      easing.type: Easing.OutCubic
    }
  }

  function compact(value, maxChars) {
    var cleaned = String(value || "")
      .split(String.fromCharCode(13)).join(" ")
      .split(String.fromCharCode(10)).join(" ")
      .split(String.fromCharCode(9)).join(" ")
    while (cleaned.indexOf("  ") >= 0) cleaned = cleaned.replace("  ", " ")
    cleaned = cleaned.trim()
    return cleaned.length > maxChars ? cleaned.slice(0, maxChars - 1) + "…" : cleaned
  }

  function showResponse(text) {
    var cleaned = compact(Markdown.cleanAssistantText(text), 360)
    if (!cleaned.length || cleaned === tickerText) return
    tickerText = cleaned
  }

  function consumeVoiceEvent(raw) {
    var event
    try {
      event = JSON.parse(String(raw || "{}"))
    } catch (error) {
      return
    }

    var id = String(event.id || "")
    var status = String(event.status || "")
    if (status === "idle" || status === "stopped") {
      liveActive = false
      lastVoiceEventKey = ""
      tickerText = ""
      return
    }
    liveActive = true
    if (!id || !status) return
    var key = id + "|" + status + "|" + Number(event.updated_at_ms || 0)
      + "|" + String(event.response || "").length
    if (key === lastVoiceEventKey) return
    lastVoiceEventKey = key

    // A finished turn leaves its answer on the bar briefly, then the bar goes idle.
    if (status === "completed" || status === "failed") tickerClearTimer.restart()
    else tickerClearTimer.stop()

    if (status === "tool_running") {
      var tc = event.tool_call || ({})
      var tName = String(tc.name || "agent")
      var tSummary = tc.args && tc.args.objective ? String(tc.args.objective)
        : (tc.args && tc.args.task ? String(tc.args.task)
        : (tc.args && tc.args.path ? String(tc.args.path) : ""))
      showResponse("[" + tName + "] " + (tSummary.length > 0 ? tSummary : "Running..."))
    } else if (status === "tool_completed") {
      var tcDone = event.tool_call || ({})
      var tDoneName = String(tcDone.name || "agent")
      showResponse("[" + tDoneName + "] Done")
    } else if (status === "transcribed") {
      showResponse("You: " + String(event.text || ""))
    } else if (status === "streaming") {
      showResponse(String(event.response || ""))
    } else if (status === "completed") {
      showResponse(String(event.response || ""))
    } else if (status === "failed") {
      showResponse("Voice request failed")
    }
  }

  onTickerTextChanged: {
    tickerAnimation.stop()
    hoverTickerTimer.stop()
    tickerLabel.x = 0
    if (root.tickerActive && hoverArea.containsMouse) hoverTickerTimer.restart()
  }

  function ensurePanel() {
    if (panelRef) return
    panelRef = panelComponent.createObject(null, {})
    if (!panelRef) {
      console.warn("[Passist] Could not create AssistantPanel:", panelComponent.errorString())
      return
    }
    panelRef.visible = false
  }

  function open() {
    ensurePanel()
    if (panelRef) panelRef.openPanel()
  }

  function close() {
    if (panelRef) panelRef.closePanel()
  }

  // The icon opens the panel, closes it, or, if it is open somewhere else (another workspace),
  // brings it here. Whether the panel is "visible" is not enough to decide: a click on a panel
  // that is open elsewhere used to close it, which looked like the icon doing nothing.
  function toggle() {
    ensurePanel()
    if (!panelRef) return
    if (!panelRef.visible) open()
    else panelProbe.running = true
  }

  function decideToggle(raw) {
    if (!panelRef) return
    var windows = []
    try { windows = JSON.parse(String(raw || "[]")) } catch (error) { windows = [] }
    var found = null
    for (var i = 0; i < windows.length; i++) {
      if (windows[i].title === "Passist" && windows[i].mapped !== false) { found = windows[i]; break }
    }
    var here = Hyprland.focusedWorkspace
    if (!found) {
      // Marked visible, but there is no window: open it again instead of "closing" nothing.
      panelRef.visible = false
      Qt.callLater(function() { root.open() })
    } else if (here && found.workspace && String(found.workspace.name) !== String(here.name)) {
      panelRef.summon()
    } else {
      close()
    }
  }

  Process {
    id: panelProbe
    command: ["hyprctl", "-j", "clients"]
    running: false
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.decideToggle(text)
    }
  }

  function togglePanel() {
    toggle()
  }

  function triggerPress(button) {
    if (button === Qt.LeftButton) togglePanel()
  }

  // Sends one JSON command to the client. When `callback` is given it is called
  // with (result, error) once the client answers the request id. Returns false
  // (after calling back with an error) if the client is not running.
  function clientCall(cmd, callback) {
    if (!clientProcess.running) {
      if (callback) callback(null, "The assistant client is not running.")
      return false
    }
    var id = "c" + (++callSeq)
    var payload = ({ id: id })
    for (var key in cmd) payload[key] = cmd[key]
    if (callback) pendingCalls[id] = callback
    clientProcess.write(JSON.stringify(payload) + "\n")
    return true
  }

  function failPendingCalls(message) {
    var waiting = pendingCalls
    pendingCalls = ({})
    for (var id in waiting) {
      try { waiting[id](null, message) } catch (error) { console.warn("[Passist] call callback failed:", error) }
    }
  }

  function setVoiceMuted(muted) {
    voiceMuted = muted
    tickerClearTimer.stop()
    if (muted) {
      liveActive = false
      lastVoiceEventKey = ""
      tickerText = ""
    } else if (clientState === "ready") {
      liveActive = true
      showResponse("Listening…")
    } else {
      liveActive = false
      showResponse("Connecting…")
    }
  }

  // Opens or closes the microphone (the old `live-toggle`). Typed prompts never need this.
  function toggleVoice() {
    return clientCall({ cmd: "mute", on: "toggle" })
  }

  function consumeClientLine(raw) {
    var line
    try {
      line = JSON.parse(String(raw || ""))
    } catch (error) {
      return
    }

    if (line.kind === "voice") {
      var eventJson = JSON.stringify(line.event || ({}))
      root.consumeVoiceEvent(eventJson)
      if (root.panelRef) root.panelRef.consumeVoiceEvent(eventJson)
    } else if (line.kind === "result") {
      var callback = pendingCalls[String(line.id)]
      if (!callback) return
      delete pendingCalls[String(line.id)]
      try {
        callback(line.result === undefined ? null : line.result, line.error ? String(line.error) : "")
      } catch (error) {
        console.warn("[Passist] call callback failed:", error)
      }
    } else if (line.kind === "status") {
      var state = String(line.state || "")
      if (state === "muted" || state === "unmuted") {
        root.setVoiceMuted(state === "muted")
        return
      }
      clientState = state
      if (!voiceMuted) {
        if (clientState === "ready") {
          liveActive = true
          showResponse("Listening…")
        } else {
          liveActive = false
          showResponse("Connecting…")
        }
      }
      if (root.panelRef) root.panelRef.clientStatus(clientState)
    } else if (line.kind === "error") {
      console.warn("[Passist] client:", String(line.message || ""))
    }
  }

  IpcHandler {
    target: "passist"
    function receiveTranscript(eventJson: string): string {
      root.consumeVoiceEvent(eventJson)
      if (root.panelRef) root.panelRef.consumeVoiceEvent(eventJson)
      return "ok"
    }
    function toggleVoice(): string {
      if (root.clientState !== "ready") return "offline"
      return root.toggleVoice() ? (root.voiceMuted ? "listening" : "muted") : "offline"
    }
    function voiceState(): string {
      return root.clientState === "ready" ? (root.voiceMuted ? "muted" : "listening") : "offline"
    }
    function ask(text: string): string {
      var value = String(text || "").trim()
      if (!value.length) return "empty"
      var session = root.panelRef && root.panelRef.sessionId ? root.panelRef.sessionId : "voice-default"
      var sent = root.clientCall({ cmd: "send_prompt", text: value, session_id: session }, function(result, error) {
        if (error && error.length) console.warn("[Passist] ask failed:", error)
      })
      return sent ? "sent" : "offline"
    }
    function panel(action: string): string {
      var verb = String(action || "toggle")
      if (verb === "open") root.open()
      else if (verb === "close") root.close()
      else if (verb === "toggle") { root.toggle(); return "toggling" }
      else if (verb !== "state") return "usage: panel open|close|toggle|state"
      return root.panelRef && root.panelRef.visible ? "open" : "closed"
    }
    function currentSessionId(): string {
      return root.panelRef ? root.panelRef.sessionId : ""
    }
  }

  Component {
    id: panelComponent
    PassistUi.AssistantPanel {
      host: root
      onResponseTicker: function(text) { root.showResponse(text) }
      onVisibleChanged: {
        if (!visible) root.forceActiveFocus()
      }
    }
  }

  Item {
    id: robotContainer
    width: root.iconWidth
    height: root.iconHeight
    x: root.tickerActive && !root.vertical ? Style.space(4) : Math.round((root.width - width) / 2)
    y: Math.round((root.height - height) / 2)

    PassistComponents.RobotFace {
      anchors.fill: parent
      hovered: hoverArea.containsMouse
      stateMode: (root.liveActive || root.tickerActive) ? "active" : "idle"
    }
  }

  Item {
    id: tickerViewport
    visible: root.tickerActive && !root.vertical
    x: robotContainer.x + robotContainer.width + Style.space(6)
    y: 0
    width: Math.max(0, root.width - x - Style.space(5))
    height: root.barSize
    clip: true

    Text {
      id: tickerLabel
      x: 0
      width: hoverArea.containsMouse ? implicitWidth : tickerViewport.width
      anchors.verticalCenter: parent.verticalCenter
      text: root.tickerText
      color: "#cbd3e4"
      font.family: Style.font.family
      font.pixelSize: 11
      elide: hoverArea.containsMouse ? Text.ElideNone : Text.ElideRight
      verticalAlignment: Text.AlignVCenter
      wrapMode: Text.NoWrap
    }
  }

  Timer {
    id: hoverTickerTimer
    interval: 380
    repeat: false
    onTriggered: {
      if (hoverArea.containsMouse && root.tickerActive
          && tickerLabel.implicitWidth > tickerViewport.width)
        tickerAnimation.start()
    }
  }

  NumberAnimation {
    id: tickerAnimation
    target: tickerLabel
    property: "x"
    from: 0
    to: Math.min(0, tickerViewport.width - tickerLabel.implicitWidth)
    duration: Math.max(1400, (tickerLabel.implicitWidth - tickerViewport.width) * 30)
    easing.type: Easing.OutCubic
  }

  // The one passist-client: mic + speaker + gateway connection + the panel's
  // data layer (sessions, history, prompts, settings). Started with the bar,
  // restarted with a short back-off if it ever exits.
  Process {
    id: clientProcess
    command: ["/usr/bin/env", "node", root.projectRoot + "/client/passist-client.mjs", "--start-muted"]
    workingDirectory: root.projectRoot
    environment: ({
      PATH: Quickshell.env("HOME") + "/.local/share/mise/shims:" + Quickshell.env("HOME") + "/.local/bin:" + Quickshell.env("PATH")
    })
    stdinEnabled: true
    running: true

    stdout: SplitParser {
      onRead: function(data) { root.consumeClientLine(data) }
    }
    stderr: SplitParser {
      onRead: function(data) { console.warn("[Passist client]", data) }
    }

    onExited: function(exitCode, exitStatus) {
      root.clientState = "offline"
      root.voiceMuted = true
      root.failPendingCalls("The assistant client stopped.")
      if (root.panelRef) root.panelRef.clientStatus("offline")
      if (!root.shuttingDown) clientRestartTimer.restart()
    }
  }

  Timer {
    id: clientRestartTimer
    interval: 2000
    repeat: false
    onTriggered: clientProcess.running = true
  }

  Timer {
    id: tickerClearTimer
    interval: 9000
    repeat: false
    onTriggered: {
      root.lastVoiceEventKey = ""
      if (root.voiceMuted) {
        root.liveActive = false
        root.tickerText = ""
      } else {
        // The mic is still open: fall back to the listening indicator, never to "idle".
        root.tickerText = ""
        root.showResponse("Listening…")
      }
    }
  }

  MouseArea {
    id: hoverArea
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    acceptedButtons: Qt.LeftButton

    onEntered: hoverTickerTimer.restart()
    onExited: {
      hoverTickerTimer.stop()
      tickerAnimation.stop()
      tickerLabel.x = 0
    }
    onClicked: root.togglePanel()
  }

  Component.onCompleted: root.ensurePanel()

  Component.onDestruction: {
    root.shuttingDown = true
    clientRestartTimer.stop()
    if (clientProcess.running) {
      clientProcess.write('{"cmd":"quit"}\n')
      clientProcess.running = false
    }
    if (root.panelRef) {
      root.panelRef.visible = false
      root.panelRef.destroy()
      root.panelRef = null
    }
  }
}
