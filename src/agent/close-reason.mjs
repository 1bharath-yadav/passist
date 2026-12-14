// Auth-rejection guard + generalized fast-fail circuit breaker and English
// error normalization for QAA's realtime providers (without modifying vendor/).
import { classifyErrorCode, normalizeErrorMessage } from './error-normalizer.mjs'

const CLOSED = 'realtime.transport_closed'
const CONNECTING = 'realtime.connecting'
const CONNECTED = 'realtime.connected'
const CONNECT_FAILED = 'realtime.connect_failed'
const PROVIDER_CLOSED = 'realtime.closed'
const REJECTED = /api key|unauthenticated|permission[_ ]denied|unexpected server response:\s*(?:401|403)\b/i
const CONNECTION_FAILURE = /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|timed out|超时|连接已关闭|unexpected server response:\s*(?:404|5\d\d)\b/i

export function createCloseReasonGuard() {
  let rejected = ''
  let provider = null

  /** Wraps a Gateway logger (and its children) so close reasons are seen. */
  const observe = logger => {
    const tap = level => (event, fields, message) => {
      if (event === CLOSED && provider && fields?.code !== 1000 && REJECTED.test(fields?.reason || '')) {
        rejected = normalizeErrorMessage(fields.reason)
        provider.missingConfigurationMessage = `${rejected} Update the key, then restart Passist.`
      }
      logger[level](event, fields, message)
    }
    return Object.freeze({ ...logger, info: tap('info'), warn: tap('warn'), child: context => observe(logger.child(context)) })
  }

  const patch = target => {
    if (typeof target?.isConfigured !== 'function') return false
    const original = target.isConfigured
    provider = target
    target.isConfigured = () => !rejected && original.call(target)
    return true
  }

  return { observe, patch }
}

/**
 * Prevents unbounded 10s reconnect storms when a realtime endpoint (such as
 * local speech-to-speech on :8765) is down or unreachable, while keeping auth
 * rejection fast-fail intact across all providers.
 */
export function createRealtimeCircuitBreaker({ maxFailures = 3, windowMs = 60_000, now = Date.now } = {}) {
  const states = new Map() // providerKey -> { failures, firstFailureAt, attemptId, countedAttemptId, trippedMessage, label, url }

  const stateFor = key => {
    const k = String(key || 'default')
    let entry = states.get(k)
    if (!entry) {
      entry = { failures: 0, firstFailureAt: 0, attemptId: 0, countedAttemptId: -1, trippedMessage: '', label: k, url: '' }
      states.set(k, entry)
    }
    return entry
  }

  const recordFailure = (key, rawMessage, { forceFatal = false } = {}) => {
    const entry = stateFor(key)
    const t = now()
    if (forceFatal) {
      const msg = normalizeErrorMessage(rawMessage, { providerLabel: entry.label, url: entry.url })
      entry.trippedMessage = msg.includes('restart') ? msg : `${msg} Update your credentials, then restart Passist.`
      return { tripped: true, message: entry.trippedMessage, failures: entry.failures }
    }
    if (entry.countedAttemptId === entry.attemptId && entry.attemptId > 0) {
      return { tripped: Boolean(entry.trippedMessage), message: entry.trippedMessage, failures: entry.failures }
    }
    entry.countedAttemptId = entry.attemptId
    if (!entry.firstFailureAt || t - entry.firstFailureAt > windowMs) {
      entry.failures = 0
      entry.firstFailureAt = t
    }
    entry.failures += 1
    if (entry.failures >= maxFailures) {
      const reason = normalizeErrorMessage(rawMessage, { providerLabel: entry.label, url: entry.url })
      entry.trippedMessage = `${reason} Circuit open after ${entry.failures} failed attempts; retry when the service is ready.`
      return { tripped: true, message: entry.trippedMessage, failures: entry.failures }
    }
    return { tripped: false, message: '', failures: entry.failures }
  }

  const reset = key => {
    if (key) {
      states.delete(String(key))
      return
    }
    states.clear()
  }

  const isTripped = key => Boolean(stateFor(key).trippedMessage)
  const snapshot = () => Object.fromEntries(
    [...states.entries()].map(([key, s]) => [key, {
      failures: s.failures,
      circuitOpen: Boolean(s.trippedMessage),
      message: s.trippedMessage || null,
    }]),
  )

  const observe = logger => {
    const tap = level => (event, fields = {}, message) => {
      const key = fields?.provider || fields?.adapter
      if (key) {
        const entry = stateFor(key)
        if (event === CONNECTING) {
          entry.attemptId += 1
        } else if (event === CONNECTED) {
          reset(key)
        } else if (event === CLOSED && fields?.code !== 1000 && REJECTED.test(fields?.reason || '')) {
          recordFailure(key, fields.reason, { forceFatal: true })
        } else if (event === CONNECT_FAILED) {
          const msg = fields?.error?.message || fields?.error || ''
          recordFailure(key, msg, { forceFatal: REJECTED.test(String(msg)) })
        } else if (event === PROVIDER_CLOSED && Number(fields?.connectedMs || 0) === 0 && !fields?.blocked) {
          recordFailure(key, 'Connection closed before handshake completed.')
        }
      }
      logger[level]?.(event, fields, message)
    }
    return Object.freeze({
      ...logger,
      info: tap('info'),
      warn: tap('warn'),
      error: tap('error'),
      fatal: tap('fatal'),
      debug: tap('debug'),
      child: context => observe(logger.child(context)),
    })
  }

  const wrapProvider = provider => {
    if (!provider || typeof provider !== 'object') return provider
    const key = provider.provider || provider.key
    const entry = stateFor(key)
    entry.label = provider.label || key
    try { entry.url = typeof provider.url === 'function' ? String(provider.url() || '') : '' } catch { entry.url = '' }

    const origIsConfigured = provider.isConfigured?.bind(provider)
    const origClassify = provider.classifyError?.bind(provider)
    const origMissing = provider.missingConfigurationMessage
    const origTimeout = provider.connectTimeoutMessage

    return new Proxy(provider, {
      get(target, prop, receiver) {
        if (prop === 'isConfigured') {
          return () => {
            if (entry.trippedMessage) return false
            return origIsConfigured ? origIsConfigured() : true
          }
        }
        if (prop === 'missingConfigurationMessage') {
          if (entry.trippedMessage) return entry.trippedMessage
          return normalizeErrorMessage(origMissing, { providerLabel: entry.label, url: entry.url })
        }
        if (prop === 'connectTimeoutMessage') {
          return normalizeErrorMessage(origTimeout, { providerLabel: entry.label, url: entry.url })
        }
        if (prop === 'classifyError') {
          return message => {
            const raw = String(message || '')
            if (REJECTED.test(raw)) {
              recordFailure(key, raw, { forceFatal: true })
              return 'fatal'
            }
            const base = origClassify ? origClassify(raw) : 'other'
            if (base === 'fatal') return 'fatal'
            if (entry.trippedMessage) return 'fatal'
            const code = classifyErrorCode(raw)
            if (CONNECTION_FAILURE.test(raw) || code === 'endpoint_unreachable' || code === 'timeout' || code === 'endpoint_not_found') {
              const res = recordFailure(key, raw)
              if (res.tripped) return 'fatal'
            }
            return base
          }
        }
        return Reflect.get(target, prop, receiver)
      },
    })
  }

  const wrapRegistry = registry => {
    if (!registry || typeof registry.resolve !== 'function') return registry
    const wrapped = new WeakMap()
    const wrap = provider => {
      if (!provider) return provider
      if (!wrapped.has(provider)) wrapped.set(provider, wrapProvider(provider))
      return wrapped.get(provider)
    }
    return new Proxy(registry, {
      get(target, prop, receiver) {
        if (prop === 'resolve') return requested => wrap(target.resolve(requested))
        if (prop === 'list') return opts => target.list(opts).map(wrap)
        return Reflect.get(target, prop, receiver)
      },
    })
  }

  return { observe, wrapProvider, wrapRegistry, reset, isTripped, snapshot, recordFailure }
}
