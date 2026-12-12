// Turn aggregator: normalizes raw QAA gateway events into the single legacy
// voice-event shape AssistantPanel.qml and BarWidget.qml already parse
// ({id, status, session_id, text, response, route, model, tool_call,
// tool_calls, updated_at_ms, error}). This is what lets both typed text and
// spoken input drive the exact same, already-proven UI code path.
//
// Verified against the real gateway (not guessed): a turn completes via
// `voice.state idle` on its own turnId+origin:"model" when nothing was
// delegated. When a task IS created (`task.running`/`task.progress` carry
// `task.turnId`), the live-feed narrates progress on separate turns the UI
// doesn't need — `task.completed`/`task.failed` already carry the final
// answer in `task.message`, which is simpler and more robust than chasing
// the spoken "announcement" turn.
//
// One turn is "current" (the one the user is looking at). If the user speaks
// again while a delegated task is still running, that turn is parked in
// `background` so its task.* events still resolve it (and it still reaches
// history) instead of being silently dropped.

import { randomUUID } from 'node:crypto'

const MAX_BACKGROUND = 20
const MAX_DETAIL = 160
const isFinal = turn => turn.status === 'completed' || turn.status === 'failed'

/** One-line, bounded view of a tool's arguments for the chat card. */
function briefArgs(args) {
  if (args == null) return ''
  const text = typeof args === 'string' ? args : JSON.stringify(args)
  return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL - 1)}…` : text
}

function freshTurn({ sessionId, text, model }) {
  return {
    id: randomUUID(), gatewayTurnId: null, sessionId, text,
    response: '', route: 'direct', model, status: 'transcribed',
    toolCalls: [], lastToolCall: undefined, segments: new Map(), taskId: null, error: null,
    activityStartedAt: new Map(),
  }
}

/** Responses of one turn (before and after a tool call), spaced apart. */
const joinSegments = parts => [...parts].reduce(
  (all, part) => (all && !/\s$/.test(all) && !/^\s/.test(part) ? `${all} ${part}` : all + part), '')

export function createTurnAggregator({ model = null, now = () => Date.now() } = {}) {
  let current = null
  const background = new Map() // taskId -> turn still waiting on its delegated task
  let cancelledEcho = null // {turnId, text} of a cancelled typed turn whose echo may still arrive

  const isOpen = () => current !== null && !isFinal(current)

  function snapshot(turn = current) {
    if (!turn) return null
    return {
      id: turn.id,
      status: turn.status,
      session_id: turn.sessionId,
      text: turn.text,
      response: turn.response,
      route: turn.route,
      model: turn.model,
      ...(turn.lastToolCall ? { tool_call: turn.lastToolCall } : {}),
      tool_calls: turn.toolCalls.slice(),
      updated_at_ms: now(),
      ...(turn.error ? { error: turn.error } : {}),
    }
  }

  function bindTurnId(turnId) {
    if (current && !current.gatewayTurnId && turnId) current.gatewayTurnId = turnId
  }

  function matchesTurn(eventTurnId) {
    if (!current) return false
    if (!eventTurnId || !current.gatewayTurnId) return true
    return eventTurnId === current.gatewayTurnId
  }

  /** Makes `turn` current; a delegated turn that is still running is parked, anything else is replaced. */
  function open(turn) {
    if (isOpen() && current.taskId) {
      background.set(current.taskId, current)
      if (background.size > MAX_BACKGROUND) background.delete(background.keys().next().value)
    }
    cancelledEcho = null
    current = turn
  }

  function turnForTask(task) {
    if (!task) return null
    if (isOpen()) {
      if (current.taskId === task.id) return current
      if (!current.taskId && current.gatewayTurnId && task.turnId === current.gatewayTurnId) return current
    }
    return background.get(task.id) ?? null
  }

  function upsertToolCall(turn, activity) {
    if (!activity || activity.kind !== 'tool' || !activity.id) return
    const status = activity.status === 'in_progress' ? 'running' : activity.status
    if (status === 'running' && !turn.activityStartedAt.has(activity.id)) turn.activityStartedAt.set(activity.id, now())
    const startedAt = turn.activityStartedAt.get(activity.id)
    const entry = {
      id: activity.id,
      name: activity.tool || activity.kind || 'agent',
      status,
      args: { task: activity.detail || activity.label || '' },
      duration_ms: startedAt != null && status !== 'running' ? Math.max(0, now() - startedAt) : 0,
    }
    const idx = turn.toolCalls.findIndex(t => t.id === entry.id)
    if (idx >= 0) turn.toolCalls[idx] = entry
    else turn.toolCalls.push(entry)
    turn.lastToolCall = entry
    turn.status = status === 'running' ? 'tool_running' : 'tool_completed'
  }

  /** Host calls this the moment it sends typed text, before any gateway reply — matches old sendPrompt's instant bubble. */
  function beginTextTurn({ sessionId, text }) {
    open(freshTurn({ sessionId, text, model }))
    return snapshot()
  }

  /**
   * The user cancelled the open turn. Later gateway events for it are ignored.
   * @returns {{taskId: string|null}} the delegated task to cancel at the gateway, if any.
   */
  function abandon() {
    if (!isOpen()) return { taskId: null }
    const { taskId, text, gatewayTurnId } = current
    cancelledEcho = { turnId: gatewayTurnId, text } // the gateway may still echo this text
    current = null
    return { taskId }
  }

  /** @param {object} event a raw gateway event. @param {{sessionId?: string}} [context] needed only to open a voice-originated turn. */
  function handle(event, context = {}) {
    if (!event || typeof event !== 'object') return null
    const type = event.type

    if (type === 'turn.started') {
      if (isOpen() && event.turnId) bindTurnId(event.turnId)
      return null
    }

    if ((type === 'transcript.final' || type === 'transcript.delta') && event.role === 'user') {
      const text = String(event.content || '').trim()
      if (!text) return null

      // Exact echo of the turn we already track locally:
      if (isOpen() && current.text === text) {
        if (event.turnId && !current.gatewayTurnId) bindTurnId(event.turnId)
        return null
      }

      if (!isOpen() && cancelledEcho !== null
          && (cancelledEcho.turnId ? cancelledEcho.turnId === event.turnId : cancelledEcho.text === text)) {
        cancelledEcho = null // echo of a typed turn the user already cancelled
        return null
      }

      // Ongoing speech in the current open transcribed turn:
      if (isOpen() && current.status === 'transcribed' && !current.taskId && matchesTurn(event.turnId)) {
        current.text = text
        if (event.turnId && !current.gatewayTurnId) current.gatewayTurnId = event.turnId
        return snapshot()
      }

      const turn = freshTurn({ sessionId: context.sessionId ?? null, text, model })
      if (event.turnId) turn.gatewayTurnId = event.turnId
      open(turn)
      return snapshot()
    }

    if (type === 'task.running' || type === 'task.progress') {
      const turn = turnForTask(event.task)
      if (!turn) return null
      turn.route = 'agent'
      turn.taskId = event.task.id
      for (const activity of event.task.activity || []) upsertToolCall(turn, activity)
      return snapshot(turn)
    }

    // The voice model's own tool calls (client tools, delegate, ...), shown live like backend tool steps.
    if (type === 'tool.call') {
      if (!isOpen() || !event.callId || !matchesTurn(event.turnId)) return null
      const status = event.status === 'received' ? 'in_progress' : event.status
      upsertToolCall(current, { id: event.callId, kind: 'tool', tool: event.name, detail: briefArgs(event.arguments), status })
      return snapshot()
    }

    if (type === 'task.completed') {
      const turn = turnForTask(event.task)
      if (!turn) return null
      turn.response = event.task.message || event.task.result || turn.response
      turn.status = 'completed'
      background.delete(event.task.id)
      return snapshot(turn)
    }

    if (type === 'task.failed') {
      const turn = turnForTask(event.task)
      if (!turn) return null
      turn.error = event.task.error || event.task.message || 'Task failed.'
      turn.status = 'failed'
      background.delete(event.task.id)
      return snapshot(turn)
    }

    if ((type === 'transcript.delta' || type === 'transcript.final') && event.role === 'assistant') {
      if (!isOpen()) return null
      if (event.origin === 'progress') return null // progress narration handled by tasks

      if (!matchesTurn(event.turnId)) return null

      const content = String(event.content || '')
      if (content) {
        // A delta is the next piece of one response; a final is that response's whole text.
        const key = event.responseId || ''
        const previous = current.segments.get(key) || ''
        current.segments.set(key, type === 'transcript.final' ? content : previous + content)
        current.response = joinSegments(current.segments.values())
        const afterOwnTool = !current.taskId && (current.status === 'tool_running' || current.status === 'tool_completed')
        if (current.status === 'transcribed' || afterOwnTool) current.status = 'streaming'
        return snapshot()
      }
      return null
    }

    if (type === 'voice.state' && event.state === 'idle' && !current?.taskId) {
      if (!isOpen()) return null
      if (event.origin === 'progress') return null
      if (!matchesTurn(event.turnId)) return null
      current.status = 'completed'
      return snapshot()
    }

    // A bare realtime error only fails the turn before any task exists; once
    // delegated, the task has its own lifecycle and keeps running regardless.
    if (type === 'error' && !current?.taskId) {
      if (!isOpen()) return null
      current.error = event.message || 'The assistant request failed.'
      current.status = 'failed'
      return snapshot()
    }

    return null
  }

  return { handle, beginTextTurn, abandon, isOpen, snapshot: () => snapshot() }
}
