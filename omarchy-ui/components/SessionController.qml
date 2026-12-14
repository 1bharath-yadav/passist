import QtQuick

// Which conversation the panel shows. Restores the saved session via ui-adapter
// open_session at startup and whenever the panel opens, keeping it if used
// recently or starting a clean one after the idle window.
Item {
  id: root
  visible: false
  width: 0
  height: 0

  required property var panel
  required property var conversationStore

  readonly property int resumeWindowMs: 10 * 60 * 1000
  property bool openCheckPending: false
  property bool loading: false

  function load() {
    if (loading) return
    loading = true
    panel.hostCall({ cmd: "open_session", max_idle_ms: resumeWindowMs }, function(result, error) {
      root.loading = false
      if (error || !result) {
        root.openCheckPending = false
        return
      }
      root.applyLoadedSession(result)
    })
  }

  function onOpen() {
    if (panel.activeSessionInitialized) {
      checkOnOpen()
    } else {
      openCheckPending = true
      load()
    }
  }

  function checkOnOpen() {
    panel.hostCall({ cmd: "open_session", session_id: panel.sessionId, max_idle_ms: resumeWindowMs }, function(result, error) {
      var next = (!error && result) ? String(result.session_id || "") : ""
      if (next.length > 0 && next !== panel.sessionId) {
        reset(false)
        panel.sessionId = next
      }
      conversationStore.refreshHistory()
    })
  }

  function reset(keepDeferredVoice) {
    panel.cancelRequest(false)
    panel.historyRequestSequence++
    panel.turns = []
    panel.pendingTurn = null
    panel.busy = false
    panel.activeVoiceEventId = ""
    panel.activeVoiceSessionId = ""
    panel.voicePendingText = ""
    panel.lastHistorySignature = ""
    if (!keepDeferredVoice) panel.deferredVoiceEventText = ""
  }

  function applyLoadedSession(result) {
    var savedId = String(result.session_id || "")
    if (!savedId) return

    var firstLoad = !panel.activeSessionInitialized
    var changed = savedId !== panel.sessionId
    if (changed) {
      reset(true)
      panel.sessionId = savedId
    }
    panel.activeSessionInitialized = true
    root.openCheckPending = false

    if (panel.deferredVoiceEventText.length > 0) {
      var eventText = panel.deferredVoiceEventText
      var eventSession = ""
      try {
        eventSession = String(JSON.parse(eventText).session_id || "")
      } catch (error) {
        panel.deferredVoiceEventText = ""
      }
      if (eventSession === panel.sessionId) {
        panel.deferredVoiceEventText = ""
        panel.consumeVoiceEvent(eventText)
      }
    }

    if (firstLoad || changed) {
      conversationStore.refreshHistory()
    }
  }
}
