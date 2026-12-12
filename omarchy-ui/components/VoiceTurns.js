.pragma library

// Pure view-model logic for the live conversation turn (no Qt APIs, so it is
// unit-tested in Node: src/frontend/test/voice-turns.test.mjs).
//
// advance()/finish() never mutate their inputs and always return NEW objects.
// A QML `var` property does not notify when the same object is assigned back,
// which is why tool calls used to appear only once the turn had finished.
//
// A "patch" is a map of AssistantPanel property names to new values.

function mergeToolCall(calls, incoming) {
  var merged = (calls || []).slice()
  if (!incoming || !incoming.id) return merged
  for (var i = 0; i < merged.length; i++) {
    if (merged[i].id === incoming.id) {
      merged[i] = incoming
      return merged
    }
  }
  merged.push(incoming)
  return merged
}

function turnSignature(items) {
  return items.map(function(item) {
    item = item || {}
    return [item.timestamp, item.user, item.assistant, item.route, item.model, item.tier]
      .map(function(part) { return String(part || "") }).join("|")
  }).join("\n")
}

/** Parses a client event; null when it lacks the id, session or status every handler needs. */
function parseEvent(raw) {
  var event
  try { event = JSON.parse(String(raw || "{}")) } catch (error) { return null }
  if (!event || !event.id || !event.session_id || !event.status) return null
  return event
}

/** Identical consecutive events are dropped; tool progress changes the call list, so it is part of the key. */
function eventKey(event) {
  var calls = event.tool_calls || []
  var last = event.tool_call || calls[calls.length - 1] || {}
  return [event.id, event.status, Number(event.updated_at_ms || 0), String(event.response || "").length,
    calls.length, last.id || "", last.status || ""].join("|")
}

/**
 * Non-terminal events (transcribed, tool_running, tool_completed, streaming).
 * state: {sessionId, activeEventId, pending, pendingText}
 * Returns {patch, scroll, ticker} or null when the event is not for the open turn.
 */
function advance(state, event) {
  var status = String(event.status)
  var transcript = String(event.text || "")
  var eventSession = String(event.session_id)

  if (status === "transcribed") {
    // Never jump away from a session the user selected after this recording began.
    if (eventSession !== state.sessionId || !transcript) return null
    return {
      scroll: true,
      patch: {
        activeVoiceEventId: String(event.id), activeVoiceSessionId: eventSession,
        voicePendingText: transcript, viewMode: "chat",
        pendingTurn: { user: transcript, assistant: "", tool_calls: [] },
        busy: true, streamStatus: "Thinking…", noticeText: ""
      }
    }
  }

  var patch = {}
  var activeId = state.activeEventId
  if (!activeId && eventSession === state.sessionId) {
    activeId = String(event.id)
    patch.activeVoiceEventId = activeId
    patch.activeVoiceSessionId = eventSession
  }
  if (String(event.id) !== activeId || eventSession !== state.sessionId) return null

  var user = transcript || state.pendingText
  var pending = state.pending || {}

  if (status === "tool_running" || status === "tool_completed") {
    patch.pendingTurn = {
      user: pending.user || user, assistant: pending.assistant || "",
      route: pending.route, model: pending.model,
      tool_calls: mergeToolCall(pending.tool_calls, event.tool_call)
    }
    patch.busy = status === "tool_running"
    return { patch: patch }
  }

  if (status === "streaming") {
    var partial = String(event.response || "")
    patch.pendingTurn = {
      user: user, assistant: partial,
      route: String(event.route || ""), model: String(event.model || ""),
      tool_calls: pending.tool_calls || event.tool_calls || []
    }
    patch.busy = true
    patch.streamStatus = partial.length ? "" : "Generating response…"
    patch.noticeText = ""
    return { patch: patch, ticker: partial }
  }
  return null
}

/**
 * Terminal events ("completed" / "failed") for the open turn.
 * Returns {patch, turns, refresh} (turns is null when the list is unchanged), or null when the
 * event belongs to another turn or session.
 */
function finish(state, event, turns, typedTurn) {
  var activeId = state.activeEventId || (String(event.session_id) === state.sessionId ? String(event.id) : "")
  if (String(event.id) !== activeId || String(event.session_id) !== state.sessionId) return null
  var patch = {
    busy: false, pendingTurn: null, voicePendingText: "", streamStatus: "", activeRequestId: "",
    activeVoiceEventId: "", activeVoiceSessionId: ""
  }
  var nextTurns = null
  var refresh = false
  if (event.status === "completed") {
    var promptText = String(event.text || "") || state.pendingText
    var answer = String(event.response || "")
    if (answer.length > 0) {
      var duplicate = turns.some(function(turn) {
        return String(turn.user || "") === promptText && String(turn.assistant || "") === answer
      })
      if (!duplicate) {
        nextTurns = turns.slice()
        nextTurns.push({
          user: promptText, assistant: answer,
          route: String(event.route || ""), model: String(event.model || ""),
          tool_calls: (state.pending && state.pending.tool_calls) || event.tool_calls || [],
          timestamp: new Date(Number(event.updated_at_ms || Date.now())).toISOString()
        })
      }
    } else if (typedTurn) {
      patch.noticeText = "The assistant returned an empty response."
    }
    refresh = true
  } else if (event.status === "failed") {
    patch.noticeText = String(event.error || "Voice request failed.")
  }
  return { patch: patch, turns: nextTurns, refresh: refresh }
}
