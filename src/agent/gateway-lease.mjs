// Stale gateway lease detection and recovery.
// When the gateway crashes or machine reboots, an orphaned gateway.lock
// can block subsequent starts if the PID was recycled or belonged to a thread.
import { readFileSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

export const GATEWAY_LOCK_SCHEMA = 'qwaudio.gateway-lock/v1'
export const DEFAULT_EXPIRY_MS = 45_000

export function defaultStateDirectory(env = process.env, home = homedir()) {
  if (env.QWAUDIO_STATE_DIR) return resolve(env.QWAUDIO_STATE_DIR)
  const config = env.QWAUDIO_CONFIG_DIR
    || resolve(env.XDG_CONFIG_HOME || resolve(home, '.config'), 'qwaudio')
  return resolve(config, 'state')
}

export function defaultReadCmdline(pid) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ')
  } catch {
    return null
  }
}

export function isGatewayProcess(pid, { readCmdline = defaultReadCmdline } = {}) {
  const cmd = readCmdline(pid)
  if (typeof cmd !== 'string') return null
  const lower = cmd.toLowerCase()
  return lower.includes('node') && (lower.includes('qwen-audio-agent') || lower.includes('passist') || lower.includes('index.mjs'))
}

async function checkHealth(origin, fetchImpl = fetch, timeoutMs = 1500) {
  if (!origin) return false
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref?.()
    const res = await fetchImpl(new URL('/api/health', origin), { signal: controller.signal })
    clearTimeout(timer)
    if (!res.ok) return false
    const data = await res.json()
    return Boolean(data?.ok && data?.gatewayInstanceId)
  } catch {
    return false
  }
}

export async function cleanStaleGatewayLease({
  stateDirectory,
  env = process.env,
  now = () => Date.now(),
  killImpl = process.kill,
  fetchImpl = fetch,
  readCmdline = defaultReadCmdline,
  expiryMs = DEFAULT_EXPIRY_MS,
} = {}) {
  const dir = stateDirectory || defaultStateDirectory(env)
  const lockPath = resolve(dir, 'gateway.lock')
  let raw
  try {
    raw = readFileSync(lockPath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { cleaned: false, reason: 'no_lock' }
    throw error
  }

  let lease
  try {
    lease = JSON.parse(raw)
  } catch {
    try { unlinkSync(lockPath) } catch {}
    return { cleaned: true, reason: 'invalid_json' }
  }

  if (lease?.schema !== GATEWAY_LOCK_SCHEMA) {
    try { unlinkSync(lockPath) } catch {}
    return { cleaned: true, reason: 'invalid_schema' }
  }

  const pid = Number(lease.pid)
  if (!Number.isInteger(pid) || pid <= 0) {
    try { unlinkSync(lockPath) } catch {}
    return { cleaned: true, reason: 'invalid_pid' }
  }

  let processAlive = false
  try {
    killImpl(pid, 0)
    processAlive = true
  } catch (error) {
    if (error?.code === 'ESRCH') processAlive = false
    else if (error?.code === 'EPERM') processAlive = true
  }

  if (!processAlive) {
    try { unlinkSync(lockPath) } catch {}
    return { cleaned: true, reason: 'dead_pid', pid }
  }

  const isGateway = isGatewayProcess(pid, { readCmdline })
  if (isGateway === false) {
    try { unlinkSync(lockPath) } catch {}
    return { cleaned: true, reason: 'recycled_pid', pid }
  }

  const heartbeatTime = lease.heartbeatAt ? new Date(lease.heartbeatAt).getTime() : 0
  const ageMs = now() - heartbeatTime
  const isHeartbeatExpired = !heartbeatTime || ageMs > expiryMs

  if (isHeartbeatExpired) {
    const origin = lease.origin || `http://127.0.0.1:${env.PORT || 3101}`
    const healthy = await checkHealth(origin, fetchImpl)
    if (!healthy) {
      try { unlinkSync(lockPath) } catch {}
      return { cleaned: true, reason: 'heartbeat_expired', pid, ageMs }
    }
  }

  return { cleaned: false, reason: 'gateway_running', pid }
}
