// Passist-owned Gateway process entrypoint (keeps vendor/qwen-audio-agent untouched).
// Differences from vendor/qwen-audio-agent/server/src/index.mjs:
// 1. Allows starting unconfigured (QWEN_AUDIO_ALLOW_UNCONFIGURED=1 default) so
//    Settings, /doctor, and text/backend flows stay available even before voice setup.
// 2. Injects an in-memory 'ollama' placeholder key for keyless loopback LLM endpoints.
// 3. Supervises managed ACP backend processes without exiting the voice gateway
//    on crash (bounded restart backoff + degraded isolation).
import { once } from 'node:events'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadRuntimeEnvironment } from '../vendor/qwen-audio-agent/shared/runtime-environment.mjs'
import { expandProcessPath } from '../vendor/qwen-audio-agent/shared/process-path.mjs'
import { ensureBackendSkills } from '../vendor/qwen-audio-agent/shared/skill-library.mjs'
import { createLogger } from '../vendor/qwen-audio-agent/shared/logger.mjs'
import { acquireGatewayLease } from '../vendor/qwen-audio-agent/shared/gateway/lease.mjs'
import { assertGatewaySetup } from '../vendor/qwen-audio-agent/shared/gateway/setup.mjs'
import { startManagedBackend } from '../vendor/qwen-audio-agent/server/src/process/managed-backend.mjs'
import { isLoopbackUrl, normalizeErrorMessage } from '../src/agent/index.mjs'

if (process.env.QWEN_AUDIO_ALLOW_UNCONFIGURED === undefined) {
  process.env.QWEN_AUDIO_ALLOW_UNCONFIGURED = '1'
}

const here = dirname(fileURLToPath(import.meta.url))
const vendorRoot = resolve(here, '../vendor/qwen-audio-agent')
const root = process.env.QWEN_AUDIO_AGENT_RUNTIME_ROOT || vendorRoot
const runtimeEnvironment = loadRuntimeEnvironment({ root })
expandProcessPath({ env: process.env, refreshCache: false })

// Keyless local Ollama / OpenAI-compatible loopback backend support without altering config.env.
if (String(process.env.AGENT_PROTOCOL || '').trim().toLowerCase() === 'llm') {
  const baseUrl = process.env.QWEN_AUDIO_AGENT_LLM_BASE_URL
    || process.env.OPENAI_BASE_URL
    || process.env.DASHSCOPE_BASE_URL
    || ''
  const hasKey = Boolean(
    String(process.env.QWEN_AUDIO_AGENT_LLM_API_KEY || process.env.DASHSCOPE_API_KEY || process.env.OPENAI_API_KEY || '').trim(),
  )
  if (!hasKey && baseUrl && isLoopbackUrl(baseUrl)) {
    process.env.QWEN_AUDIO_AGENT_LLM_API_KEY = 'ollama'
  }
}

const logger = createLogger({
  component: 'gateway',
  fileName: 'gateway.log',
})

const CRASH_WINDOW_MS = 30_000
const MAX_BACKEND_CRASHES = 3

let backendRuntime = null
let agentClient = null
let stopPromise = null
let exitTimer = null
let backendRestartTimer = null
let gatewayLease = null
let gatewayHeartbeat = null
let closeGatewayApplication = null
const crashTimestamps = []

function stop(signal = 'SIGTERM') {
  if (stopPromise) return stopPromise
  clearInterval(gatewayHeartbeat)
  clearTimeout(backendRestartTimer)
  stopPromise = Promise.all([
    backendRuntime?.stop?.(signal),
    agentClient?.close?.(),
    closeGatewayApplication?.(),
  ]).catch(error => {
    logger.error('backend.stop_failed', { error })
  }).finally(() => logger.flush())
  return stopPromise
}

function stopAndExit(signal) {
  if (!exitTimer) {
    exitTimer = setTimeout(() => process.exit(0), 2000)
  }
  stop(signal).finally(() => process.exit(0))
}

function attachBackendSupervisor(runtime) {
  const managed = runtime?.child
  if (!managed) return
  const handleExit = (code, signal) => {
    if (stopPromise) return
    const now = Date.now()
    while (crashTimestamps.length && now - crashTimestamps[0] > CRASH_WINDOW_MS) crashTimestamps.shift()
    crashTimestamps.push(now)
    logger.warn('backend.exited', {
      code,
      signal,
      crashesInWindow: crashTimestamps.length,
      isolated: true,
    })
    if (crashTimestamps.length >= MAX_BACKEND_CRASHES) {
      logger.error('backend.degraded', {
        reason: `Backend process exited ${crashTimestamps.length} times within ${CRASH_WINDOW_MS / 1000}s; voice gateway stays active without backend restarts.`,
      })
      return
    }
    const delayMs = 1000 * Math.pow(2, crashTimestamps.length - 1)
    clearTimeout(backendRestartTimer)
    backendRestartTimer = setTimeout(() => {
      if (stopPromise) return
      launchManagedBackend().catch(error => {
        logger.warn('backend.restart_failed', { message: normalizeErrorMessage(error?.message || error) })
      })
    }, delayMs)
    backendRestartTimer.unref?.()
  }
  if (managed.exitCode != null || managed.signalCode != null) {
    handleExit(managed.exitCode, managed.signalCode)
  } else {
    managed.once('exit', handleExit)
  }
}

async function launchManagedBackend() {
  try {
    backendRuntime = await startManagedBackend({ root, logger })
    attachBackendSupervisor(backendRuntime)
  } catch (error) {
    logger.warn('backend.start_failed', {
      message: normalizeErrorMessage(error?.message || error),
      isolated: true,
    })
  }
}

try {
  assertGatewaySetup()
  const owner = process.env.QWEN_AUDIO_GATEWAY_OWNER
    || (process.env.QWEN_AUDIO_AGENT_DESKTOP === '1' ? 'desktop' : 'cli')
  gatewayLease = acquireGatewayLease(runtimeEnvironment.stateDirectory, { owner })
  process.env.QWEN_AUDIO_GATEWAY_INSTANCE_ID = gatewayLease.instanceId
  process.env.QWEN_AUDIO_GATEWAY_STARTED_AT = new Date().toISOString()
  logger.info('gateway.lease_acquired', { instanceId: gatewayLease.instanceId, owner })

  try {
    ensureBackendSkills({ protocol: process.env.AGENT_PROTOCOL })
  } catch (error) {
    logger.warn('skills.backfill_failed', { message: normalizeErrorMessage(error?.message || error) })
  }

  await launchManagedBackend()

  const agentModule = await import('../vendor/qwen-audio-agent/server/src/backend/adapters/agent-client.mjs')
  agentClient = agentModule.agent

  process.once('SIGINT', () => stopAndExit('SIGINT'))
  process.once('SIGTERM', () => stopAndExit('SIGTERM'))
  if (process.connected) process.once('disconnect', () => stopAndExit('SIGTERM'))
  process.once('exit', () => {
    clearInterval(gatewayHeartbeat)
    clearTimeout(backendRestartTimer)
    backendRuntime?.close?.()
    agentClient?.close?.()
    gatewayLease?.release?.()
  })

  const gatewayApplication = await import('../vendor/qwen-audio-agent/server/src/app/bootstrap.mjs')
  const { server } = gatewayApplication
  closeGatewayApplication = gatewayApplication.close
  if (!server.listening) await once(server, 'listening')

  const address = server.address()
  const port = address && typeof address === 'object' ? address.port : Number(process.env.PORT || 3101)
  const configuredHost = process.env.HOST || '127.0.0.1'
  const host = ['0.0.0.0', '::', '[::]'].includes(configuredHost) ? '127.0.0.1' : configuredHost
  gatewayLease.update({ state: 'ready', origin: `http://${host}:${port}` })
  gatewayHeartbeat = setInterval(() => gatewayLease?.update(), 15_000)
  gatewayHeartbeat.unref?.()
} catch (error) {
  clearInterval(gatewayHeartbeat)
  clearTimeout(backendRestartTimer)
  stop()
  gatewayLease?.release?.()
  logger.fatal('gateway.start_failed', { message: normalizeErrorMessage(error?.message || error), error })
  process.exitCode = 1
}
