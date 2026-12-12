import QtQuick
import Quickshell
import Quickshell.Io

// Which conversation the panel shows. Restores the saved session at startup and, every time the
// panel opens, keeps it if it was used recently or starts a clean one, so reopening the panel
// hours later never brings back an old chat. The client decides (it knows when the session was last
// used) and the voice connection follows the session it picks.
Item {
  id: root
  visible: false
  width: 0
  height: 0

  // The AssistantPanel (conversation state, hostCall(), consumeVoiceEvent(), cancelRequest())
  // and its ConversationStore (saveActiveSession(), refreshHistory()).
  required property var panel
  required property var conversationStore

  // Reopening within this window continues the conversation; after it, a clean one starts.
  readonly property int resumeWindowMs: 10 * 60 * 1000
  property bool openCheckPending: false

  function load() { reader.running = true }

  // Called when the panel opens.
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
        conversationStore.saveActiveSession()
      }
      conversationStore.refreshHistory()
    })
  }

  // Clears everything tied to the previous conversation.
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

  function applyPersisted(raw) {
    var savedId = ""
    try {
      savedId = String(JSON.parse(raw || "{}").session_id || "")
    } catch (error) {
      return
    }
    if (!savedId) return

    var firstLoad = !panel.activeSessionInitialized
    var changed = savedId !== panel.sessionId
    if (changed) {
      reset(true)
      panel.sessionId = savedId
      panel.hostCall({ cmd: "set_session", session_id: savedId })
    }
    panel.activeSessionInitialized = true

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

    if (openCheckPending) {
      openCheckPending = false
      checkOnOpen()
    } else if (firstLoad || changed) {
      conversationStore.refreshHistory()
    }
  }

  Process {
    id: reader
    command: ["cat", Quickshell.env("HOME") + "/.local/state/passist/active-session.json"]
    running: false
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.applyPersisted(text)
    }
    stderr: StdioCollector { waitForEnd: true }
  }
}
