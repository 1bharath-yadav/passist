// Passist gateway composition root (replaces QAA's default bootstrap via register.mjs).
// Wires:
//   - Live tool-activity feed (createLiveFeed)
//   - Generalized realtime circuit breaker & English close/error normalization
//   - Per-Passist-session ACP backend isolation (`ownerId::sessionId`)
//   - Keyless local loopback Ollama LLM backend support
//   - `passist.voice.reset` client event to reset tripped voice circuits on retry
import { createGatewayApplication } from '../vendor/qwen-audio-agent/server/src/app/gateway-application.mjs'
import { createTaskAnnouncementRuntime } from '../vendor/qwen-audio-agent/server/src/voice/announcement/task-announcement-runtime.mjs'
import { defaultRealtimeProviderRegistry } from '../vendor/qwen-audio-agent/server/src/voice/realtime-provider.mjs'
import { agent as defaultAgent, createAgentClient } from '../vendor/qwen-audio-agent/server/src/backend/adapters/agent-client.mjs'
import { BackendWorkRuntime } from '../vendor/qwen-audio-agent/server/src/backend/backend-work-runtime.mjs'
import { config } from '../vendor/qwen-audio-agent/server/src/core/config.mjs'
import { logger } from '../vendor/qwen-audio-agent/server/src/core/logger.mjs'
import {
  createLiveFeed,
  createRealtimeCircuitBreaker,
  createSessionScopedBackend,
  isLoopbackUrl,
} from '../src/agent/index.mjs'
import { isValidSessionId } from '../src/session/index.mjs'

const circuitBreaker = createRealtimeCircuitBreaker({ maxFailures: 3, windowMs: 60_000 })
const wrappedRegistry = circuitBreaker.wrapRegistry(defaultRealtimeProviderRegistry)
const observedLogger = circuitBreaker.observe(logger)

let baseAgent = defaultAgent
if (
  config.agentProtocol === 'llm'
  && !config.backends?.llm?.apiKey
  && isLoopbackUrl(config.backends?.llm?.baseUrl)
) {
  baseAgent = createAgentClient({
    protocol: 'llm',
    timeoutMs: config.agentTimeoutMs,
    backends: { llm: { ...config.backends.llm, apiKey: 'ollama' } },
  })
}

const { agent: scopedAgent, backendRuntime: scopedBackendRuntime, setActiveSession } = createSessionScopedBackend({
  agent: baseAgent,
  createWorkRuntime: backend => new BackendWorkRuntime({ backend }),
})

const intervalMs = Number(process.env.PASSIST_FEED_INTERVAL_MS) || 5000
const speak = process.env.PASSIST_SPEAK_PROGRESS === '1'
let application

const taskAnnouncementFactory = createLiveFeed({
  getTaskManager: () => application.services.taskManager,
  createDefault: createTaskAnnouncementRuntime,
  intervalMs,
  speak,
})

const clientEventDefinitions = [
  {
    name: 'passist.voice.reset',
    schema: {
      safeParse: value => (
        value === undefined
        || (value && typeof value === 'object' && !Array.isArray(value)
          && (value.provider === undefined || (typeof value.provider === 'string' && value.provider.length <= 80)))
      )
        ? { success: true, data: value || {} }
        : { success: false, error: new Error('invalid payload') },
    },
    route: 'handle',
    handle(event, effects) {
      circuitBreaker.reset(event?.data?.provider || '')
      effects?.publishClientState?.('voice_circuit_reset', { ok: true, circuit: circuitBreaker.snapshot() })
    },
  },
  {
    name: 'passist.session.set',
    schema: {
      safeParse: value => (
        value && typeof value === 'object' && !Array.isArray(value)
        && value.ownerId === undefined
        && isValidSessionId(value.sessionId)
      )
        ? { success: true, data: { sessionId: value.sessionId } }
        : { success: false, error: new Error('invalid session payload') },
    },
    route: 'handle',
    handle(event, effects) {
      const ownerId = String(event?.source?.ownerId || '').trim()
      const fromSessionId = String(event?.source?.sessionId || '').trim()
      if (ownerId) {
        setActiveSession(event.data.sessionId, { ownerId, fromSessionId })
      }
      effects?.publishClientState?.('session_set', { ok: true, sessionId: event.data.sessionId })
    },
  },
]

application = createGatewayApplication({
  agent: scopedAgent,
  backendRuntime: scopedBackendRuntime,
  realtimeProviderRegistry: wrappedRegistry,
  taskAnnouncementFactory,
  logger: observedLogger,
  clientEventDefinitions,
})

export const app = application.app
export const server = application.server
export const services = application.services
export const start = application.start
export const close = application.close
