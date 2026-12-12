// UI adapter: the data layer between the Omarchy QML panel and the Gateway.
//
// Replaces the old Rust service's HTTP API (/v1/route/stream, /v1/sessions,
// /v1/history, /v1/cancel) and its live-transcript.json relay with JSON lines
// over the single passist-client process:
//
//   out  {"kind":"voice","event":{id,status,session_id,text,response,...}}   typed and spoken turns alike
//        {"kind":"result","id":"c1","result":{...}} | {"id":"c1","error":"..."}
//   in   send_prompt {text, session_id} | cancel | set_session {session_id}
//        open_session {session_id?, max_idle_ms} -> {session_id, fresh}: resume, or start clean after an idle gap
//        sessions {limit} | history {session_id, limit} | get_settings | set_settings {agent?, provider?}
//
// Pure logic: sockets, devices and files come in as arguments, so it is
// unit-testable with fakes (like bridge.mjs).
//
// All work runs through one queue. That keeps events in order and guarantees a
// finished turn is saved *before* the panel is told it finished, so the
// history request the panel makes next always sees it.

import { appendTurn, createTurnAggregator, DEFAULT_SESSION_ID, DEFAULT_STATE_DIR, getHistory, isValidSessionId, listSessions, newSessionId } from '../session/index.mjs'
import { readSettings, writeSettings } from '../agent/index.mjs'

/**
 * @param {object} io
 * @param {(line: object) => void} io.emit            one JSON line for the UI
 * @param {(text: string) => Promise<boolean>|boolean} io.sendText   typed text into the live session (false = could not send)
 * @param {() => void} io.interrupt                   stop the response in progress
 * @param {(taskId: string) => Promise<unknown>} io.cancelTask       cancel a delegated task at the Gateway
 * @param {string|null} [io.model]                    attribution shown on assistant messages
 * @param {string} [io.stateDir]                      session store directory
 * @param {string} [io.initialSessionId]
 * @param {(sessionId: string) => void} [io.onSessionChange]  the active session changed (the voice connection follows it)
 * @param {{configPath?: string, catalogs: object}} [io.settings]
 * @param {() => number} [io.now]
 */
export function createUiAdapter({
  emit, sendText, interrupt, cancelTask,
  model = null, stateDir = DEFAULT_STATE_DIR, initialSessionId = DEFAULT_SESSION_ID,
  settings, now = Date.now, onSessionChange = () => {},
}) {
  const aggregator = createTurnAggregator({ model, now })
  let activeSession = isValidSessionId(initialSessionId) ? initialSessionId : DEFAULT_SESSION_ID
  let chain = Promise.resolve()

  /** The one place the active session changes, so the voice connection always follows it. */
  function setActive(id) {
    if (id === activeSession) return false
    activeSession = id
    onSessionChange(id)
    return true
  }

  function enqueue(job) {
    const run = chain.then(job)
    chain = run.catch(() => {})
    return run
  }

  const emitVoice = event => emit({ kind: 'voice', event })

  async function persist(snapshot) {
    const sessionId = isValidSessionId(snapshot.session_id) ? snapshot.session_id : activeSession
    await appendTurn({
      sessionId, stateDir,
      turn: {
        user: snapshot.text,
        assistant: snapshot.response,
        route: snapshot.route,
        model: snapshot.model,
        tool_calls: snapshot.tool_calls,
        timestamp: new Date(snapshot.updated_at_ms).toISOString(),
      },
    })
  }

  /** Runs `work` in order and answers the UI's request id with its result or error. */
  async function reply(cmd, work) {
    try {
      emit({ kind: 'result', id: cmd.id ?? null, result: await enqueue(work) })
    } catch (error) {
      emit({ kind: 'result', id: cmd.id ?? null, error: String(error?.message || error) })
    }
    return true
  }

  const settingsOrThrow = () => {
    if (!settings?.catalogs) throw new Error('settings are not available')
    return settings
  }

  return {
    /** Feed every raw Gateway event here (after the bridge has handled audio). */
    onGatewayEvent(event) {
      return enqueue(async () => {
        const snapshot = aggregator.handle(event, { sessionId: activeSession })
        if (!snapshot) return
        if (snapshot.status === 'completed' && snapshot.response.trim()) {
          try {
            await persist(snapshot)
          } catch (error) {
            emit({ kind: 'error', message: `could not save the conversation: ${error.message}` })
          }
        }
        emitVoice(snapshot)
      }).catch(error => emit({ kind: 'error', message: String(error?.message || error) }))
    },

    /** One UI command. Resolves true when handled, false for commands that are not ours. */
    async command(cmd) {
      switch (cmd?.cmd) {
        case 'send_prompt':
          return reply(cmd, async () => {
            const text = String(cmd.text || '').trim()
            if (!text) throw new Error('empty message')
            if (aggregator.isOpen()) throw new Error('The assistant is still answering the previous message.')
            if (isValidSessionId(cmd.session_id)) setActive(cmd.session_id)
            emitVoice(aggregator.beginTextTurn({ sessionId: activeSession, text })) // instant bubble
            if (await sendText(text) === false) {
              aggregator.abandon()
              throw new Error('Not connected to the assistant gateway.')
            }
            return { ok: true }
          })

        case 'cancel':
          return reply(cmd, async () => {
            const { taskId } = aggregator.abandon()
            interrupt()
            if (taskId) Promise.resolve(cancelTask(taskId)).catch(() => {}) // best effort; the turn is already closed
            return { ok: true, task_id: taskId }
          })

        case 'set_session':
          return reply(cmd, async () => {
            if (!isValidSessionId(cmd.session_id)) throw new Error('invalid session id')
            setActive(cmd.session_id)
            return { session_id: activeSession }
          })

        // The panel opened: keep working in the current session if it was used recently,
        // otherwise start a clean one. An empty session is already clean and is kept.
        case 'open_session':
          return reply(cmd, async () => {
            if (isValidSessionId(cmd.session_id)) setActive(cmd.session_id)
            const maxIdle = Number(cmd.max_idle_ms)
            const { items } = await listSessions({ limit: 500, stateDir })
            const entry = items.find(item => item.session_id === activeSession)
            const idleMs = entry ? now() - Date.parse(entry.updated_at) : 0
            const fresh = Boolean(entry) && Number.isFinite(maxIdle) && maxIdle >= 0 && idleMs > maxIdle
            if (fresh) setActive(newSessionId(now))
            return { session_id: activeSession, fresh }
          })

        case 'sessions':
          return reply(cmd, () => listSessions({ limit: cmd.limit ?? 40, stateDir }))

        case 'history':
          return reply(cmd, () => getHistory({ sessionId: cmd.session_id, limit: cmd.limit ?? 30, stateDir }))

        case 'get_settings':
          return reply(cmd, () => readSettings(settingsOrThrow()))

        case 'set_settings':
          return reply(cmd, async () => {
            const { configPath, catalogs } = settingsOrThrow()
            const changes = {}
            if (cmd.agent !== undefined) changes.agent = String(cmd.agent)
            if (cmd.provider !== undefined) changes.provider = String(cmd.provider)
            const result = await writeSettings({ configPath, changes, catalogs })
            return { ...(await readSettings({ configPath, catalogs })), restart_required: result.changed }
          })

        default:
          return false
      }
    },

    /** The session typed and spoken turns are saved to right now. */
    activeSessionId: () => activeSession,

    /** Resolves when everything received so far has been processed (tests, shutdown). */
    idle: () => chain,
  }
}
