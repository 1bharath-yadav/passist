// Turn aggregator: normalizes raw QAA gateway events into the single voice-event
// shape AssistantPanel.qml and BarWidget.qml parse ({id, status, session_id,
// text, response, route, model, tool_call, tool_calls, updated_at_ms, error}).
//
// Invariants enforced here:
// 1. Once a turn receives a Gateway `turnId`, untagged events (`!event.turnId`)
//    never match or complete it.
// 2. An untagged `voice.state:idle` (no `turnId` and no `origin`, e.g., from
//    upstream socket disconnect) NEVER completes an open turn with empty response;
//    instead it fails the turn with an explicit error so QML notifies the user.
// 3. Transport disconnects (`voice.connection` / `voice.transport` becoming
//    `unavailable` | `disconnected` | `failed`) fail open non-delegated turns
//    that have not completed yet.

import { randomUUID } from 'node:crypto'

const MAX_BACKGROUND = 20
const MAX_DETAIL = 160
const isFinal = turn => turn.status === 'completed' || turn.status === 'failed'

function briefArgs(args) {
  if (args == null) return ''
  const text = typeof args === 'string' ? args : JSON.stringify(args)
  return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL - 1)}…` : text
}

function freshTurn({ sessionId, text, model, route = 'direct', taskId = null }) {
  return {
    id: randomUUID(),
    gatewayTurnId: null,
    sessionId,
    text,
    response: '',
    route,
    model,
    status: 'transcribed',
    toolCalls: [],
    lastToolCall: undefined,
    segments: new Map(),
    taskId,
    error: null,
    activityStartedAt: new Map(),
  }
}

const joinSegments = parts => [...parts].reduce(
  (all, part) => (all && !/\s$/.test(all) && !/^\s/.test(part) ? `${all} ${part}` : all + part),
  '',
)

export function createTurnAggregator({ model = null, now = () => Date.now() } = {}) {
  let defaultModel = model
  let current = null
  const background = new Map()
  let cancelledEcho = null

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

  function bindTaskId(taskId) {
    if (current && taskId) {
      current.taskId = String(taskId)
      current.route = 'agent'
    }
  }

  function matchesTurn(eventTurnId) {
    if (!current) return false
    if (current.gatewayTurnId && !eventTurnId) return false
    if (!eventTurnId || !current.gatewayTurnId) return true
    return eventTurnId === current.gatewayTurnId
  }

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

  function beginTextTurn({ sessionId, text }) {
    open(freshTurn({ sessionId, text, model: defaultModel }))
    return snapshot()
  }

  function failCurrent(message) {
    if (!isOpen()) return null
    current.error = String(message || 'The assistant request failed.')
    current.status = 'failed'
    return snapshot()
  }

  function abandon() {
    if (!isOpen()) return { taskId: null }
    const { taskId, text, gatewayTurnId } = current
    cancelledEcho = { turnId: gatewayTurnId, text }
    current = null
    return { taskId }
  }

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

      if (isOpen() && current.text === text) {
        if (event.turnId && !current.gatewayTurnId) bindTurnId(event.turnId)
        return null
      }

      if (!isOpen() && cancelledEcho !== null
          && (cancelledEcho.turnId ? cancelledEcho.turnId === event.turnId : cancelledEcho.text === text)) {
        cancelledEcho = null
        return null
      }

      if (isOpen() && current.status === 'transcribed' && !current.taskId && matchesTurn(event.turnId)) {
        current.text = text
        if (event.turnId && !current.gatewayTurnId) current.gatewayTurnId = event.turnId
        return snapshot()
      }

      const turn = freshTurn({ sessionId: context.sessionId ?? null, text, model: defaultModel })
      if (event.turnId) turn.gatewayTurnId = event.turnId
      open(turn)
      return snapshot()
    }

    if (type === 'task.accepted' || type === 'task.running' || type === 'task.progress') {
      const turn = turnForTask(event.task)
      if (!turn) return null
      turn.route = 'agent'
      turn.taskId = event.task.id
      for (const activity of event.task.activity || []) upsertToolCall(turn, activity)
      if (type === 'task.accepted' && !(event.task.activity || []).length) return null
      return snapshot(turn)
    }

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

    if (type === 'task.failed' || type === 'task.cancelled') {
      const turn = turnForTask(event.task)
      if (!turn) return null
      turn.error = event.task.error || event.task.message || (type === 'task.cancelled' ? 'Task cancelled.' : 'Task failed.')
      turn.status = 'failed'
      background.delete(event.task.id)
      return snapshot(turn)
    }

    if ((type === 'transcript.delta' || type === 'transcript.final') && event.role === 'assistant') {
      if (!isOpen()) return null
      if (event.origin === 'progress') return null
      if (!matchesTurn(event.turnId)) return null

      const content = String(event.content || '')
      if (content) {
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
      // Untagged voice.state:idle without origin and without turnId comes from
      // upstream disconnect/init, never from a completed model turn.
      if ((!event.turnId && !event.origin) || (!event.turnId && current.gatewayTurnId)) {
        return failCurrent('The voice connection ended before this turn completed.')
      }
      if (!matchesTurn(event.turnId)) return null
      current.status = 'completed'
      return snapshot()
    }

    if ((type === 'voice.connection' || type === 'voice.transport')
        && ['unavailable', 'disconnected', 'failed'].includes(String(event.state || '').toLowerCase())) {
      if (!isOpen() || current.taskId || event.origin === 'progress') return null
      return failCurrent(event.message || event.error || 'The voice connection ended before this turn completed.')
    }

    if (type === 'error' && !current?.taskId) {
      if (!isOpen()) return null
      return failCurrent(event.message || 'The assistant request failed.')
    }

    return null
  }

  return {
    handle,
    beginTextTurn,
    bindTaskId,
    failCurrent,
    abandon,
    isOpen,
    setModel(nextModel) { defaultModel = nextModel ?? null },
    snapshot: () => snapshot(),
  }
}
