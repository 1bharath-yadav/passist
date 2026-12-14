// Backend wrappers around untouched vendor/qwen-audio-agent:
// 1. Isolates ACP coordinator sessions per Passist sessionId (`ownerId::sessionId`)
//    so "New conversation" never leaks coding-agent context across chats.
// 2. Allows loopback Ollama / OpenAI-compatible endpoints without an API key.
// 3. Normalizes Mandarin backend errors into crisp English.
import { normalizeErrorMessage } from './error-normalizer.mjs'

const MAX_TRACKED_TASKS = 500

export function isLoopbackUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim())
    return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

export function scopedOwnerId(ownerId, sessionId) {
  const owner = String(ownerId || '').trim()
  const session = String(sessionId || '').trim()
  if (!owner) return owner
  if (!session || session === 'main') return owner
  if (owner.includes(`::${session}`)) return owner
  return `${owner}::${session}`
}

function wrapError(error) {
  if (!error) return error
  const message = normalizeErrorMessage(error.message || error)
  if (message !== error.message) {
    try { error.message = message } catch { return Object.assign(new Error(message), error) }
  }
  return error
}

/**
 * Wraps QAA's `agent` and `BackendWorkRuntime` so each Passist sessionId gets
 * its own ACP coordinator scope without modifying `vendor/qwen-audio-agent`.
 */
export function createSessionScopedBackend({ agent, createWorkRuntime }) {
  const taskScope = new Map() // taskId -> scopedOwnerId
  const activeSessions = new Map() // `${ownerId}\0${fromSessionId}` -> sessionId

  const scopeKey = (ownerId, fromSessionId = '') => `${String(ownerId || '').trim()}\0${String(fromSessionId || '').trim()}`

  const setActiveSession = (sessionId, { ownerId = '', fromSessionId = '' } = {}) => {
    const sid = String(sessionId || '').trim()
    const owner = String(ownerId || '').trim()
    if (!sid || !owner) return
    activeSessions.set(scopeKey(owner, fromSessionId), sid)
  }

  const resolveSession = (options = {}) => {
    const owner = String(options.ownerId || '').trim()
    const rawSession = String(options.sessionId || '').trim()
    if (!owner) return rawSession
    return activeSessions.get(scopeKey(owner, rawSession)) || rawSession
  }

  const remember = (taskId, ownerId) => {
    const id = String(taskId || '').trim()
    if (!id || !ownerId) return
    taskScope.delete(id)
    taskScope.set(id, ownerId)
    while (taskScope.size > MAX_TRACKED_TASKS) taskScope.delete(taskScope.keys().next().value)
  }

  const resolveOwner = (taskId, options = {}) => {
    const id = String(taskId || '').trim()
    const mapped = id ? taskScope.get(id) : null
    if (mapped) return mapped
    const session = resolveSession(options)
    if (session) return scopedOwnerId(options.ownerId, session)
    return options.ownerId
  }

  const scopedAgent = {
    get enabled() { return agent.enabled },
    get protocol() { return agent.protocol },
    get label() { return agent.label },
    describe: () => agent.describe(),
    health: () => agent.health(),
    start: (options = {}) => agent.start(options),
    submit: (work, options = {}) => Promise.resolve().then(() => agent.submit(work, options)).catch(err => { throw wrapError(err) }),
    status: (taskId, options = {}) => agent.status(taskId, { ...options, ownerId: resolveOwner(taskId, options) }),
    cancel: (taskId, options = {}) => agent.cancel(taskId, { ...options, ownerId: resolveOwner(taskId, options) }),
    update: (taskId, input, options = {}) => agent.update(taskId, input, { ...options, ownerId: resolveOwner(taskId, options) }),
    respondAuthorization: (taskId, authId, decision, options = {}) =>
      agent.respondAuthorization(taskId, authId, decision, { ...options, ownerId: resolveOwner(taskId, options) }),
    respondInput: (taskId, inputId, response, options = {}) =>
      agent.respondInput(taskId, inputId, response, { ...options, ownerId: resolveOwner(taskId, options) }),
    subscribe: listener => agent.subscribe(listener),
    canRecoverDelegatedWork: task => agent.canRecoverDelegatedWork(task),
    recoverDelegatedWork: (task, options = {}) => {
      const owner = taskScope.get(task?.id) || scopedOwnerId(task?.ownerId, resolveSession(task))
      return agent.recoverDelegatedWork({ ...task, ownerId: owner }, { ...options, ownerId: owner })
    },
    uiUrl: (options = {}) => {
      const session = resolveSession(options)
      return agent.uiUrl({
        ...options,
        ownerId: session ? scopedOwnerId(options.ownerId, session) : options.ownerId,
      })
    },
    close: () => agent.close(),
  }

  const innerRuntime = createWorkRuntime(scopedAgent)

  const scopedRuntime = {
    backend: scopedAgent,
    run(input, options = {}) {
      const owner = scopedOwnerId(options.ownerId, resolveSession(options))
      remember(options.taskId, owner)
      return Promise.resolve().then(() => innerRuntime.run(input, { ...options, ownerId: owner })).catch(err => {
        throw wrapError(err)
      })
    },
    runIsolated(input, options = {}) {
      return innerRuntime.runIsolated(input, options)
    },
    cancel(taskId, options = {}) {
      return innerRuntime.cancel(taskId, { ...options, ownerId: resolveOwner(taskId, options) })
    },
    canUpdate() {
      return innerRuntime.canUpdate()
    },
    update(taskId, input, options = {}) {
      return innerRuntime.update(taskId, input, { ...options, ownerId: resolveOwner(taskId, options) })
    },
    status(taskId, options = {}) {
      return innerRuntime.status(taskId, { ...options, ownerId: resolveOwner(taskId, options) })
    },
    respondInput(taskId, inputId, response, options = {}) {
      return innerRuntime.respondInput(taskId, inputId, response, { ...options, ownerId: resolveOwner(taskId, options) })
    },
  }

  return { agent: scopedAgent, backendRuntime: scopedRuntime, scopedOwnerId, taskScope, setActiveSession }
}
