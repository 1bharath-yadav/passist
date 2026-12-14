#!/usr/bin/env node
// Passist client: single GatewayClient connection + PipeWire audio + QML JSON-lines bridge.
// Flags: --no-audio, --text-only, --start-muted.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { GatewayClient } from '../vendor/qwen-audio-agent/shared/gateway/client-sdk.mjs'
import { GatewayClientCapability, GatewayClientProtocolEvent } from '../vendor/qwen-audio-agent/shared/protocol/gateway-client-protocol.mjs'
import { GatewayClientEvent, GatewayServerEvent } from '../vendor/qwen-audio-agent/shared/protocol/realtime-events.mjs'
import { backendDefinitions } from '../vendor/qwen-audio-agent/shared/backend/catalog.mjs'
import { DEFAULT_REALTIME_PROVIDER, realtimeProviderDefinition, realtimeProviderNames } from '../vendor/qwen-audio-agent/shared/realtime-provider-catalog.mjs'
import { createPlayback } from '../vendor/qwen-audio-agent/tui/src/playback.mjs'
import { startPortAudioVoiceIO } from '../vendor/qwen-audio-agent/tui/src/portaudio-voice-io.mjs'
import { normalizeErrorMessage, probeEnvironment, readIntelligenceSettings } from '../src/agent/index.mjs'
import { createBridge, createEventTrace, createSupervisedAudio, createUiAdapter, resolveAudioPython, startPipeWireVoiceIO } from '../src/frontend/index.mjs'
import { runDirectOllamaTurn } from '../src/frontend/ollama-fallback.mjs'
import { readActiveSession } from '../src/session/index.mjs'
import { createToolbox, shouldConfirmBackendPermission } from '../src/tools/index.mjs'

const execFileAsync = promisify(execFile)
const port = process.env.PORT || 3101
const origin = process.env.PASSIST_GATEWAY_URL || `ws://127.0.0.1:${port}`
const httpOrigin = origin.replace(/^ws/, 'http')
const wsUrl = new URL('/api/realtime', origin)
const textOnly = process.argv.includes('--text-only')
const noAudio = textOnly || process.argv.includes('--no-audio')
const startMuted = process.argv.includes('--start-muted')

const stateDir = process.env.XDG_STATE_HOME ? join(process.env.XDG_STATE_HOME, 'passist') : join(homedir(), '.local', 'state', 'passist')
const activeSessionPath = join(stateDir, 'active-session.json')
const trace = createEventTrace(process.env.PASSIST_EVENT_TRACE || (existsSync(join(stateDir, 'trace-events')) ? join(stateDir, 'events.trace') : ''))
const emit = line => { trace.ui(line); process.stdout.write(`${JSON.stringify(line)}\n`) }
const fail = message => emit({ kind: 'error', message: normalizeErrorMessage(message) })

const settingsCatalogs = {
  agents: backendDefinitions().filter(d => d.id !== 'acp').map(d => ({ id: d.id, label: d.label })),
  providers: realtimeProviderNames().map(id => {
    const def = realtimeProviderDefinition(id)
    return { id, label: def.label, aliases: def.aliases }
  }),
  defaultProvider: DEFAULT_REALTIME_PROVIDER,
  intelligence: true,
}

let currentSettings = await readIntelligenceSettings({ catalogs: settingsCatalogs }).catch(() => null)
let duplex = process.env.PASSIST_DUPLEX === 'half' ? 'half' : (currentSettings?.duplex || 'full')
let permissionMode = currentSettings?.permissionMode || 'ask-higher-risk'
let sessionBackendAllowed = false
let lastProbe = await probeEnvironment({ gatewayUrl: httpOrigin }).catch(() => null)
let healthSnapshot = null
let client = null
let audio = null
let bridge = null
let fallbackAbort = null

const publishActiveSession = sessionId => client?.request(GatewayClientProtocolEvent.CLIENT_EVENT_PUBLISH, {
  name: 'passist.session.set',
  data: { sessionId },
}).catch(() => {})

async function fetchHealth() {
  try {
    const res = await fetch(new URL('/api/health', httpOrigin))
    if (!res.ok) return null
    healthSnapshot = await res.json()
    return healthSnapshot
  } catch { return null }
}

await fetchHealth()
const inputSampleRate = () => Number(healthSnapshot?.realtimeInputSampleRate) || 16000

const pendingPermissions = new Map()
function requestApproval(permission) {
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      if (!pendingPermissions.has(permission.id)) return
      pendingPermissions.delete(permission.id)
      emit({ kind: 'permission', action: 'resolved', id: permission.id, decision: 'reject' })
      resolve('reject')
    }, 90_000)
    timer.unref?.()
    pendingPermissions.set(permission.id, { resolve, timer, permission })
    emit({ kind: 'permission', action: 'requested', permission })
  })
}

const resolvedEnabledTools = () => (currentSettings
  ? (currentSettings.toolsEnabled === false ? 'none' : currentSettings.tools)
  : process.env.PASSIST_TOOLS)

const toolbox = createToolbox({
  permissionMode,
  enabledTools: resolvedEnabledTools(),
  sendImage: image => Boolean(client?.supports?.(GatewayClientCapability.INPUT_IMAGE_BUFFER) && client?.send({ type: GatewayClientEvent.IMAGE_APPEND, image })),
  confirm: req => requestApproval(req),
})

const send = event => client?.send(event) === true
const sink = () => audio || {
  write: () => true, clear() {},
  done: id => { setImmediate(() => { playback.started(id); playback.ended(id) }); return true },
}
const playback = createPlayback({
  audioSink: { write: (...a) => sink().write(...a), done: id => sink().done(id), clear: () => sink().clear?.() },
  onError: fail,
  onStarted: responseId => {
    emit({ kind: 'status', state: 'audio_status', speaking: true })
    send({ type: GatewayClientEvent.PLAYBACK_STARTED, responseId })
  },
  onEnded: responseId => {
    emit({ kind: 'status', state: 'audio_status', speaking: false })
    send({ type: GatewayClientEvent.PLAYBACK_ENDED, responseId })
  },
  onCancelled: responseId => {
    emit({ kind: 'status', state: 'audio_status', speaking: false })
    send({ type: GatewayClientEvent.PLAYBACK_CANCELLED, responseId })
  },
  onIdle: () => {
    emit({ kind: 'status', state: 'audio_status', speaking: false })
    bridge?.onPlaybackIdle()
  },
})

bridge = createBridge({
  send, emit, playback, duplex, startMuted,
  request: (type, payload) => client.request(type, payload),
  setCapture: enabled => audio?.setCaptureEnabled(enabled),
  onVoiceRetry: () => {
    client?.request(GatewayClientProtocolEvent.CLIENT_EVENT_PUBLISH, { name: 'passist.voice.reset', data: {} }).catch(() => {})
  },
})

async function restartGatewayServices(written) {
  currentSettings = (written && written.provider)
    ? written
    : await readIntelligenceSettings({ catalogs: settingsCatalogs, ollamaModels: lastProbe?.ollama?.models || [] }).catch(() => currentSettings)
  if (process.platform === 'linux') {
    const hasS2SUnit = await execFileAsync('systemctl', ['--user', 'cat', 'passist-s2s.service']).then(() => true).catch(() => false)
    if (hasS2SUnit) {
      if (currentSettings?.provider === 'speech-to-speech') {
        await execFileAsync('systemctl', ['--user', 'enable', '--now', 'passist-s2s.service']).catch(() => {})
        await execFileAsync('systemctl', ['--user', 'restart', 'passist-s2s.service']).catch(() => {})
      } else {
        const s2sActive = await execFileAsync('systemctl', ['--user', 'is-active', '--quiet', 'passist-s2s.service']).then(() => true).catch(() => false)
        if (s2sActive) await execFileAsync('systemctl', ['--user', 'stop', 'passist-s2s.service']).catch(() => {})
      }
    }
    await execFileAsync('systemctl', ['--user', 'restart', 'passist.service']).catch(() => {})
  } else if (process.platform === 'darwin') {
    const uid = typeof process.getuid === 'function' ? process.getuid() : ''
    await execFileAsync('launchctl', ['kickstart', '-k', `gui/${uid}/app.passist.assistant`]).catch(() => {})
  }
  for (let i = 0; i < 30; i += 1) {
    const h = await fetchHealth()
    if (h?.ok) break
    await new Promise(r => setTimeout(r, 350))
  }
  currentSettings = await readIntelligenceSettings({ catalogs: settingsCatalogs, ollamaModels: lastProbe?.ollama?.models || [] }).catch(() => currentSettings)
  duplex = process.env.PASSIST_DUPLEX === 'half' ? 'half' : (currentSettings?.duplex || 'full')
  permissionMode = currentSettings?.permissionMode || permissionMode
  sessionBackendAllowed = false
  toolbox.setPermissionMode(permissionMode)
  toolbox.setEnabledTools(resolvedEnabledTools())
  adapter.setModel(activeModelAttribution())
  audio?.configure?.({ captureRate: inputSampleRate(), duplex })
  connect(adapter.activeSessionId())
  return { restarted: true, health: healthSnapshot }
}

const activeModelAttribution = () => {
  if (healthSnapshot?.backend?.enabled !== false && healthSnapshot?.backend?.kind) return healthSnapshot.backend.kind
  if (healthSnapshot?.realtimeModel) return healthSnapshot.realtimeModel
  if (currentSettings && currentSettings.agent !== 'none') return currentSettings.agent
  return currentSettings?.voiceModel || currentSettings?.provider || null
}

const adapter = createUiAdapter({
  emit,
  model: activeModelAttribution(),
  stateDir: process.env.PASSIST_SESSIONS_DIR || undefined,
  activeSessionPath,
  initialSessionId: await readActiveSession(activeSessionPath),
  settings: { catalogs: settingsCatalogs, intelligence: true },
  onSessionChange: sessionId => {
    publishActiveSession(sessionId)
  },
  getOllamaModels: () => lastProbe?.ollama?.models || [],
  interrupt: () => {
    fallbackAbort?.abort()
    fallbackAbort = null
    return bridge.command({ cmd: 'interrupt' })
  },
  cancelTask: taskId => client?.request('task.cancel', { task_id: taskId }),
  sendText: async text => {
    if (!bridge.isGatewayConnected()) return false
    if (!bridge.isVoiceBlocked()) return bridge.command({ cmd: 'text', text })
    if (!healthSnapshot) await fetchHealth()
    if (healthSnapshot?.backend?.enabled !== false && healthSnapshot?.backend?.kind) {
      const res = await client.request('task.create', { message: { parts: [{ type: 'text', text }] } })
      return { ok: true, taskId: res?.task?.id }
    }
    if (!lastProbe?.ollama?.reachable || !lastProbe.ollama.models?.length) {
      lastProbe = await probeEnvironment({ gatewayUrl: httpOrigin }).catch(() => lastProbe)
    }
    if (lastProbe?.ollama?.reachable) {
      const installed = lastProbe.ollama.models || []
      const configured = currentSettings?.voiceModel
      const targetModel = (configured && (installed.includes(configured) || (!installed.length && currentSettings?.provider === 'speech-to-speech')))
        ? configured
        : (installed[0] || 'gemma4:e2b')
      fallbackAbort?.abort()
      const ac = new AbortController()
      fallbackAbort = ac
      void runDirectOllamaTurn({
        text, model: targetModel, baseUrl: lastProbe.ollama.url, signal: ac.signal,
        onEvent: event => {
          if (!ac.signal.aborted) adapter.onGatewayEvent(event)
        },
      }).catch(err => {
        if (!ac.signal.aborted) adapter.onGatewayEvent({ type: 'error', message: err.message })
      }).finally(() => {
        if (fallbackAbort === ac) fallbackAbort = null
      })
      return { ok: true }
    }
    throw new Error(bridge.state().voiceError || 'Voice service is offline and no backend agent is configured.')
  },
  onProbe: async () => {
    lastProbe = await probeEnvironment({ gatewayUrl: httpOrigin })
    await fetchHealth()
    return { ...lastProbe, bridge: bridge.state(), audioAlive: Boolean(audio?.isAlive?.()) }
  },
  onRestartGateway: restartGatewayServices,
  onPermissionRespond: async ({ id, decision, source }) => {
    const entry = pendingPermissions.get(id)
    if (entry) {
      clearTimeout(entry.timer)
      pendingPermissions.delete(id)
      entry.resolve(decision)
      emit({ kind: 'permission', action: 'resolved', id, decision })
      return { ok: true, id, decision }
    }
    if (source === 'backend') {
      const qaaDecision = decision === 'always' ? 'always' : (decision === 'once' || decision === 'task' ? 'task' : 'reject')
      if (qaaDecision === 'always') sessionBackendAllowed = true
      await client?.request(GatewayClientProtocolEvent.PERMISSION_RESPOND, { permission_id: id, decision: qaaDecision })
      emit({ kind: 'permission', action: 'resolved', id, decision })
    }
    return { ok: true, id, decision }
  },
})

const audioBackend = String(process.env.PASSIST_AUDIO_BACKEND || 'auto').trim().toLowerCase()
if (!noAudio && audioBackend !== 'none' && audioBackend !== 'off' && audioBackend !== 'disabled') {
  const startPipeWire = () => createSupervisedAudio({
    startWorker: startPipeWireVoiceIO,
    captureSampleRate: inputSampleRate(),
    duplexMode: duplex,
    python: resolveAudioPython() || 'python3',
    onAudio: chunk => bridge.onMicAudio(chunk),
    onPlaybackStarted: id => playback.started(id),
    onPlaybackEnded: id => playback.ended(id),
    onBargeIn: () => {
      playback.clear('user_interruption')
      send({ type: GatewayClientEvent.INTERRUPT })
    },
    onError: fail,
    onStatus: s => emit({ kind: 'status', state: 'audio_status', ...s }),
  })
  const startPortAudio = () => startPortAudioVoiceIO({
    captureSampleRate: inputSampleRate(),
    duplexMode: duplex,
    python: resolveAudioPython(),
    onAudio: chunk => bridge.onMicAudio(chunk),
    onPlaybackStarted: id => playback.started(id),
    onPlaybackEnded: id => playback.ended(id),
    onError: fail,
    onExit: ({ code, signal }) => { audio = null; fail(`audio helper exited: ${code ?? signal}`) },
  })
  try {
    if (audioBackend === 'portaudio') {
      audio = await startPortAudio()
    } else if (audioBackend === 'pipewire') {
      audio = await startPipeWire()
    } else {
      try {
        audio = await startPipeWire()
      } catch {
        audio = await startPortAudio()
      }
    }
    audio.setCaptureEnabled(false)
  } catch (audioError) {
    fail(`audio unavailable (${audioError.message}); continuing without mic/speaker`)
  }
}

const clientInstanceId = `passist-${randomUUID()}`

function handleBackendPermissionEvent(event) {
  const perm = event?.permission
  if (!perm?.id) return
  if (!shouldConfirmBackendPermission({ permission: perm, mode: permissionMode, sessionAllowed: sessionBackendAllowed })) {
    client?.request(GatewayClientProtocolEvent.PERMISSION_RESPOND, {
      permission_id: perm.id,
      decision: permissionMode === 'yolo' ? 'always' : 'task',
    }).catch(() => {})
    return
  }
  requestApproval({
    id: perm.id,
    source: 'backend',
    taskId: perm.taskId,
    tool: perm.category || perm.operation?.kind || 'agent',
    summary: perm.summary || 'Allow backend agent action?',
    risk: 'high',
  }).then(decision => {
    const qaaDecision = decision === 'always' ? 'always' : (decision === 'once' || decision === 'task' ? 'task' : 'reject')
    if (qaaDecision === 'always') sessionBackendAllowed = true
    return client?.request(GatewayClientProtocolEvent.PERMISSION_RESPOND, { permission_id: perm.id, decision: qaaDecision })
  }).catch(() => {})
}

function connect(sessionId) {
  const previous = client
  client = null
  previous?.stop()
  const url = new URL(wsUrl)
  url.searchParams.set('sessionId', sessionId)
  const unmuted = !(bridge ? bridge.isMuted() : startMuted)
  const instance = new GatewayClient({
    url: url.toString(),
    createSocket: target => new WebSocket(target),
    clientType: 'desktop',
    clientVersion: '0.5.0',
    clientInstanceId,
    clientLabel: 'Passist',
    takeover: false,
    capabilities: [
      GatewayClientCapability.INPUT_AUDIO, GatewayClientCapability.INPUT_TEXT,
      GatewayClientCapability.PLAYBACK_RECEIPTS, GatewayClientCapability.TASK_COMMANDS,
      GatewayClientCapability.PERMISSION_RESPOND, GatewayClientCapability.CONVERSATION_HISTORY,
      GatewayClientCapability.CLIENT_EVENTS, GatewayClientCapability.SESSION_OUTPUT_VOICE,
      GatewayClientCapability.SESSION_REPLAY,
    ],
    tools: toolbox.definitions,
    onAction: toolbox.handle,
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    configure: {
      voiceEnabled: !textOnly,
      inputEnabled: unmuted && !textOnly,
      outputEnabled: unmuted && !textOnly,
      textOnly,
    },
    onStatus: status => {
      if (client !== instance) return
      if (status.state === 'ready') {
        publishActiveSession(adapter.activeSessionId())
        fetchHealth().then(h => {
          if (h && client === instance) {
            adapter.setModel(activeModelAttribution())
            audio?.configure?.({ captureRate: inputSampleRate() })
          }
        }).catch(() => {})
      }
      const errMsg = status.error ? normalizeErrorMessage(status.error.message || status.error.type || status.error) : ''
      bridge.status(status.state, errMsg ? { error: errMsg } : {})
    },
    onEvent: event => {
      if (client !== instance) return
      const normalized = event?.type === GatewayServerEvent.ERROR && event.message
        ? { ...event, message: normalizeErrorMessage(event.message) }
        : event
      if (normalized.type === GatewayServerEvent.VOICE_READY && normalized.inputSampleRate) {
        audio?.configure?.({ captureRate: Number(normalized.inputSampleRate) || 16000 })
      }
      if (normalized.type === 'task.permission.requested') {
        handleBackendPermissionEvent(normalized)
      }
      trace.gateway(normalized)
      bridge.onEvent(normalized)
      if (normalized.type !== GatewayServerEvent.AUDIO_DELTA && normalized.type !== GatewayServerEvent.AUDIO_DONE) {
        adapter.onGatewayEvent(normalized)
      }
    },
  })
  client = instance
  instance.start()
}

connect(adapter.activeSessionId())
if (startMuted) emit({ kind: 'status', state: 'muted' })

createInterface({ input: process.stdin }).on('line', async line => {
  let cmd
  try { cmd = JSON.parse(line) } catch { return fail('invalid JSON command') }
  try {
    if (cmd?.cmd === 'quit') return shutdown()
    if (await adapter.command(cmd)) return
    if (await bridge.command(cmd) === false) fail(`unknown command: ${cmd?.cmd}`)
  } catch (error) { fail(error.message) }
})

function shutdown() {
  fallbackAbort?.abort()
  fallbackAbort = null
  for (const [, entry] of pendingPermissions) {
    clearTimeout(entry.timer)
    entry.resolve('reject')
  }
  pendingPermissions.clear()
  bridge?.dispose?.()
  client?.stop()
  playback.close()
  audio?.close()
  process.exit(0)
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
