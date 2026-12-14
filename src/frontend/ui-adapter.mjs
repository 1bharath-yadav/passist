// UI adapter: the single data layer between the Omarchy QML panel and the Gateway.
//
// Invariants:
// - Switching sessions never forces Gateway WebSocket reconnection; Passist
//   manages session persistence and active-session.json cleanly.
// - Failed sends emit a terminal failed turn snapshot before rejecting so QML /
//   BarWidget / VoiceHud never leave orphaned transcribed turns.
// - Intelligence settings, environment probes, gateway restarts, and permission
//   responses share one serialized command queue.

import {
  appendTurn,
  createTurnAggregator,
  DEFAULT_SESSION_ID,
  DEFAULT_STATE_DIR,
  getHistory,
  isValidSessionId,
  listSessions,
  newSessionId,
  writeActiveSession,
} from '../session/index.mjs'
import {
  readIntelligenceSettings,
  readSettings,
  writeIntelligenceSettings,
  writeSettings,
} from '../agent/index.mjs'

const INTELLIGENCE_KEYS = new Set([
  'geminiLive',
  'voiceModel',
  's2sUrl',
  'toolsEnabled',
  'tools',
  'permissionMode',
  'voiceHud',
  'duplex',
])

export function createUiAdapter({
  emit,
  sendText,
  interrupt,
  cancelTask,
  model = null,
  stateDir = DEFAULT_STATE_DIR,
  activeSessionPath = '',
  initialSessionId = DEFAULT_SESSION_ID,
  settings,
  now = Date.now,
  onSessionChange = () => {},
  onProbe,
  onRestartGateway,
  onPermissionRespond,
  getOllamaModels = () => [],
}) {
  const aggregator = createTurnAggregator({ model, now })
  let activeSession = isValidSessionId(initialSessionId) ? initialSessionId : DEFAULT_SESSION_ID
  let chain = Promise.resolve()

  function setActive(id) {
    if (id === activeSession) return false
    activeSession = id
    if (activeSessionPath) writeActiveSession(activeSessionPath, id, now).catch(() => {})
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
      sessionId,
      stateDir,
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

  const readCurrentSettings = async ({ extended = false } = {}) => {
    const cfg = settingsOrThrow()
    const base = await readSettings(cfg)
    if (!extended && !cfg.intelligence) return base
    const intel = await readIntelligenceSettings({ ...cfg, ollamaModels: getOllamaModels() })
    return { ...base, ...intel }
  }

  return {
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

    async command(cmd) {
      switch (cmd?.cmd) {
        case 'send_prompt':
          return reply(cmd, async () => {
            const text = String(cmd.text || '').trim()
            if (!text) throw new Error('empty message')
            if (aggregator.isOpen()) throw new Error('The assistant is still answering the previous message.')
            if (isValidSessionId(cmd.session_id)) setActive(cmd.session_id)
            emitVoice(aggregator.beginTextTurn({ sessionId: activeSession, text }))
            let sent
            try {
              sent = await sendText(text, { sessionId: activeSession })
            } catch (error) {
              const failed = aggregator.failCurrent(error?.message || 'Not connected to the assistant gateway.')
              if (failed) emitVoice(failed)
              throw error
            }
            if (sent === false) {
              const failed = aggregator.failCurrent('Not connected to the assistant gateway.')
              if (failed) emitVoice(failed)
              throw new Error('Not connected to the assistant gateway.')
            }
            if (sent && typeof sent === 'object' && sent.taskId) {
              aggregator.bindTaskId(sent.taskId)
            }
            return { ok: true }
          })

        case 'cancel':
          return reply(cmd, async () => {
            const { taskId } = aggregator.abandon()
            interrupt()
            if (taskId) Promise.resolve(cancelTask(taskId)).catch(() => {})
            return { ok: true, task_id: taskId }
          })

        case 'set_session':
          return reply(cmd, async () => {
            if (!isValidSessionId(cmd.session_id)) throw new Error('invalid session id')
            setActive(cmd.session_id)
            return { session_id: activeSession }
          })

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
          return reply(cmd, () => listSessions({ limit: cmd.limit ?? 40, query: cmd.query ?? '', stateDir }))

        case 'history':
          return reply(cmd, () => getHistory({ sessionId: cmd.session_id || activeSession, limit: cmd.limit ?? 30, stateDir }))

        case 'get_settings':
          return reply(cmd, () => readCurrentSettings({ extended: Boolean(cmd.extended || settings?.intelligence) }))

        case 'set_settings':
          return reply(cmd, async () => {
            const { configPath, catalogs, intelligence } = settingsOrThrow()
            const hasIntel = intelligence || Object.keys(cmd).some(k => INTELLIGENCE_KEYS.has(k))
            if (hasIntel) {
              const changes = {}
              for (const key of ['agent', 'provider', ...INTELLIGENCE_KEYS]) {
                if (cmd[key] !== undefined) changes[key] = cmd[key]
              }
              const result = await writeIntelligenceSettings({ configPath, changes, catalogs, ollamaModels: getOllamaModels(), createIfMissing: true })
              return { ...result, restart_required: result.changed }
            }
            const changes = {}
            if (cmd.agent !== undefined) changes.agent = String(cmd.agent)
            if (cmd.provider !== undefined) changes.provider = String(cmd.provider)
            const result = await writeSettings({ configPath, changes, catalogs })
            return { ...(await readSettings({ configPath, catalogs })), restart_required: result.changed }
          })

        case 'apply_and_restart':
          return reply(cmd, async () => {
            const { configPath, catalogs } = settingsOrThrow()
            const changes = cmd.changes && typeof cmd.changes === 'object' ? cmd.changes : null
            let written = null
            if (changes && Object.keys(changes).length > 0) {
              written = await writeIntelligenceSettings({ configPath, changes, catalogs, ollamaModels: getOllamaModels(), createIfMissing: true })
            }
            const restarted = onRestartGateway ? await onRestartGateway(written) : { restarted: false }
            const updated = await readCurrentSettings({ extended: true })
            return { ok: true, ...updated, ...restarted, restart_required: false }
          })

        case 'probe':
          return reply(cmd, async () => (onProbe ? onProbe() : { ok: true }))

        case 'permission_respond':
          return reply(cmd, async () => {
            if (!onPermissionRespond) throw new Error('permission handler unavailable')
            return onPermissionRespond({
              id: String(cmd.permission_id || ''),
              decision: String(cmd.decision || 'reject'),
              source: String(cmd.source || ''),
            })
          })

        default:
          return false
      }
    },

    activeSessionId: () => activeSession,
    setModel: nextModel => aggregator.setModel(nextModel),
    idle: () => chain,
  }
}
