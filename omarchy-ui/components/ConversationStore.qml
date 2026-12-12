import QtQuick
import Quickshell
import Quickshell.Io
import "VoiceTurns.js" as VoiceTurns

// Conversation data for the assistant window: the active session id and its file,
// saved turns, the session list and gateway settings. Every read/write goes to
// the client process through panel.hostCall; this holds no window layout state.
Item {
  id: root
  visible: false
  width: 0
  height: 0

  // The AssistantPanel: hostCall(), noticeText, viewMode, openSession().
  required property var panel

  property string sessionId: "voice-default"
  property bool activeSessionInitialized: false
  property var turns: []
  property var sessions: []
  property int historyRequestSequence: 0
  property string lastHistorySignature: ""
  property string lastSessionsSignature: ""

  // Settings page: {agent, provider, agents: [...], providers: [...]}
  property var gatewaySettings: ({})
  property bool restartRequired: false

  FileView {
    id: activeSessionFile
    path: Quickshell.env("HOME") + "/.local/state/passist/active-session.json"
    atomicWrites: true
    watchChanges: false
    printErrors: false
  }

  function saveActiveSession() {
    activeSessionFile.setText(JSON.stringify({
      session_id: sessionId,
      updated_at: new Date().toISOString()
    }) + "\n")
    panel.hostCall({ cmd: "set_session", session_id: sessionId })
  }

  // direction: +1 = next in the list, -1 = previous.
  function cycleSession(direction) {
    panel.hostCall({ cmd: "sessions", limit: 40 }, function(result, error) {
      if (error || !result) return
      var items = result.items || []
      if (items.length === 0) return
      var current = -1
      for (var i = 0; i < items.length; i++) {
        if (String(items[i].session_id) === root.sessionId) { current = i; break }
      }
      var next = (current + direction + items.length) % items.length
      var target = String(items[next].session_id || "")
      if (target && target !== root.sessionId) panel.openSession(target, true)
    })
  }

  function refreshSessions() {
    panel.hostCall({ cmd: "sessions", limit: 40 }, function(result, error) {
      if (error || !result) {
        panel.noticeText = "Could not load saved conversations."
        return
      }
      var items = result.items || []
      var signature = JSON.stringify(items.map(function(item) {
        return [item.session_id, item.title, item.preview, item.updated_at, item.message_count]
      }))
      if (signature !== root.lastSessionsSignature) {
        root.lastSessionsSignature = signature
        root.sessions = items
      }
      panel.noticeText = ""
    })
  }

  function refreshHistory() {
    var requestedSession = sessionId
    var requestSequence = ++historyRequestSequence
    panel.hostCall({ cmd: "history", session_id: requestedSession, limit: 30 }, function(result, error) {
      if (requestSequence !== root.historyRequestSequence || requestedSession !== root.sessionId)
        return
      if (error || !result) {
        panel.noticeText = "The assistant is not reachable."
        return
      }
      if (String(result.session_id || requestedSession) !== requestedSession) return

      // The saved history is authoritative, but only replace the list when it
      // actually changed: reassigning an identical list rebuilds every message.
      var items = result.items || []
      var signature = VoiceTurns.turnSignature(items)
      if (signature !== root.lastHistorySignature) {
        root.lastHistorySignature = signature
        root.turns = items
      }
      if (panel.viewMode === "chat" && root.turns.length > 0
          && panel.noticeText.indexOf("The assistant is not reachable") === 0)
        panel.noticeText = ""
    })
  }

  function loadSettings() {
    panel.hostCall({ cmd: "get_settings" }, function(result, error) {
      if (error || !result) {
        panel.noticeText = "Could not load settings."
        return
      }
      root.gatewaySettings = result
    })
  }

  function saveSetting(key, value) {
    var change = ({ cmd: "set_settings" })
    change[key] = String(value || "")
    panel.hostCall(change, function(result, error) {
      if (error || !result) {
        panel.noticeText = error.length > 0 ? error : "Could not save the setting."
        return
      }
      panel.noticeText = ""
      root.gatewaySettings = result
      if (result.restart_required === true) root.restartRequired = true
    })
  }
}
