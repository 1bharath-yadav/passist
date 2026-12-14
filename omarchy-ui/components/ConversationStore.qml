import QtQuick
import Quickshell
import Quickshell.Io
import "VoiceTurns.js" as VoiceTurns

// Owns session selection, turn/session history projection, Intelligence settings,
// environment probe, and apply-and-restart calls through panel.hostCall().
Item {
  id: root

  required property var panel

  property string sessionId: "session-" + Date.now()
  property bool activeSessionInitialized: false
  property var turns: []
  property var sessions: []
  property string sessionQuery: ""
  property int historyRequestSequence: 0
  property string lastHistorySignature: ""
  property string lastSessionsSignature: ""

  property var gatewaySettings: ({})
  property var envProbe: ({})
  property bool restartRequired: false
  property bool applyPending: false
  property string settingsNote: ""

  FileView {
    id: activeSessionFile
    path: (Quickshell.env("XDG_STATE_HOME") || (Quickshell.env("HOME") + "/.local/state")) + "/passist/active-session.json"
    printErrors: false
  }

  function saveActiveSession() {
    activeSessionFile.setText(JSON.stringify({
      session_id: sessionId,
      updated_at_ms: Date.now()
    }))
    panel.hostCall({ cmd: "set_session", session_id: sessionId })
  }

  function cycleSession(direction) {
    if (panel.busy) return
    panel.hostCall({ cmd: "sessions", limit: 40 }, function(result, error) {
      if (error && error.length > 0) return
      var items = result && Array.isArray(result.items) ? result.items : []
      if (items.length <= 1) return
      var current = -1
      for (var i = 0; i < items.length; i++) {
        if (String(items[i].session_id) === root.sessionId) { current = i; break }
      }
      var next = current < 0 ? 0 : (current + direction + items.length) % items.length
      var target = String(items[next].session_id || "")
      if (target && target !== root.sessionId) panel.openSession(target, true)
    })
  }

  function refreshSessions(query) {
    if (query !== undefined) sessionQuery = String(query || "")
    panel.hostCall({ cmd: "sessions", limit: 40, query: sessionQuery }, function(result, error) {
      if (error && error.length > 0) {
        panel.noticeText = "Could not load saved conversations."
        return
      }
      var items = result && Array.isArray(result.items) ? result.items : []
      var signature = JSON.stringify(items.map(function(item) {
        return [item.session_id, item.title, item.preview, item.updated_at, item.message_count]
      })) + "|" + sessionQuery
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
      if (requestSequence !== root.historyRequestSequence || requestedSession !== root.sessionId) return
      if (error && error.length > 0) {
        panel.noticeText = "The assistant is not reachable."
        return
      }
      if (String((result && result.session_id) || requestedSession) !== requestedSession) return
      var items = result && Array.isArray(result.items) ? result.items : []
      var signature = VoiceTurns.turnSignature(items)
      if (signature !== root.lastHistorySignature) {
        root.lastHistorySignature = signature
        root.turns = items
      }
      if (panel.viewMode === "chat" && root.turns.length > 0
          && panel.noticeText.indexOf("The assistant is not reachable") === 0) {
        panel.noticeText = ""
      }
    })
  }

  function loadSettings() {
    panel.hostCall({ cmd: "get_settings", extended: true }, function(result, error) {
      if (error && error.length > 0) {
        panel.noticeText = "Could not load settings."
        return
      }
      if (result) {
        root.gatewaySettings = result
        panel.syncFromSettings(result)
      }
      panel.noticeText = ""
    })
  }

  function refreshProbe() {
    panel.hostCall({ cmd: "probe" }, function(result, error) {
      if (!error && result) root.envProbe = result
    })
  }

  function applyAndRestart(changes, callback) {
    applyPending = true
    settingsNote = "Saving and restarting..."
    panel.hostCall({ cmd: "apply_and_restart", changes: changes || ({}) }, function(result, error) {
      applyPending = false
      if (error && error.length > 0) {
        settingsNote = error
        if (callback) callback(false, error)
        return
      }
      var nextSettings = result && (result.settings || result)
      if (nextSettings && nextSettings.provider !== undefined) {
        root.gatewaySettings = nextSettings
        panel.syncFromSettings(nextSettings)
      }
      root.restartRequired = false
      settingsNote = result && result.restarted === false
        ? (result.message || "Saved configuration.")
        : "Applied and restarted."
      refreshProbe()
      if (callback) callback(true, settingsNote)
    })
  }
}
