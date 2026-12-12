#!/usr/bin/env node
// Passist client: Gateway Client Protocol + mic/speaker, UI over JSON lines.
//   stdout: {"kind":"event"|"voice"|"status"|"result"|"error", ...}
//   stdin:  {"cmd":"text"|"mute"|"interrupt"|"send"|"request", ...}  (device/gateway, see bridge.mjs)
//           {"cmd":"send_prompt"|"cancel"|"set_session"|"sessions"|"history"|"get_settings"|"set_settings", ...}  (panel, see ui-adapter.mjs)
// Flags: --no-audio (no devices; voice session still active), --text-only (no voice session), --start-muted (mic stays closed until {"cmd":"mute","on":false|"toggle"}). Env: PASSIST_GATEWAY_URL, PASSIST_DUPLEX=half|full, PORT.
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { GatewayClient } from '../vendor/qwen-audio-agent/shared/gateway/client-sdk.mjs'
import { GatewayClientCapability } from '../vendor/qwen-audio-agent/shared/protocol/gateway-client-protocol.mjs'
import { GatewayClientEvent, GatewayServerEvent } from '../vendor/qwen-audio-agent/shared/protocol/realtime-events.mjs'
import { createPlayback } from '../vendor/qwen-audio-agent/tui/src/playback.mjs'
import { startPortAudioVoiceIO } from '../vendor/qwen-audio-agent/tui/src/portaudio-voice-io.mjs'
import { backendDefinitions } from '../vendor/qwen-audio-agent/shared/backend/catalog.mjs'
import { DEFAULT_REALTIME_PROVIDER, realtimeProviderDefinition, realtimeProviderNames } from '../vendor/qwen-audio-agent/shared/realtime-provider-catalog.mjs'
import { readSettings } from '../src/agent/index.mjs'
import { readActiveSession } from '../src/session/index.mjs'
import { createBridge, createEventTrace, createUiAdapter, resolveAudioPython } from '../src/frontend/index.mjs'
import { createToolbox } from '../src/tools/index.mjs'

const port = process.env.PORT || 3101
const origin = process.env.PASSIST_GATEWAY_URL || `ws://127.0.0.1:${port}`
const wsUrl = new URL('/api/realtime', origin)
const textOnly = process.argv.includes('--text-only') // no voice at all (chat UI only)
const noAudio = textOnly || process.argv.includes('--no-audio') // no mic/speaker devices; voice session still runs
const startMuted = process.argv.includes('--start-muted')
const duplex = process.env.PASSIST_DUPLEX === 'full' ? 'full' : 'half'

const stateDir = join(homedir(), '.local', 'state', 'passist')
const trace = createEventTrace(process.env.PASSIST_EVENT_TRACE || (existsSync(join(stateDir, 'trace-events')) ? join(stateDir, 'events.trace') : ''))
const emit = line => { trace.ui(line); process.stdout.write(`${JSON.stringify(line)}\n`) }
const fail = message => emit({ kind: 'error', message: String(message) })

async function inputSampleRate() {
  try {
    const health = await (await fetch(new URL('/api/health', origin.replace(/^ws/, 'http')))).json()
    return Number(health.realtimeInputSampleRate) || 16000
  } catch { return 16000 }
}

let client
// read_file / write_file / shell / screenshot are given to the voice model directly as GCP client tools.
const toolbox = createToolbox({ sendImage: image => client?.send({ type: GatewayClientEvent.IMAGE_APPEND, image }) === true })
let bridge
let audio = null
const send = event => client?.send(event) === true
const sink = () => audio || {
  write: () => true, clear() {},
  done: id => { setImmediate(() => { playback.started(id); playback.ended(id) }); return true },
}
const playback = createPlayback({
  audioSink: { write: (...a) => sink().write(...a), done: id => sink().done(id), clear: () => sink().clear?.() },
  onError: fail,
  onStarted: responseId => send({ type: GatewayClientEvent.PLAYBACK_STARTED, responseId }),
  onEnded: responseId => send({ type: GatewayClientEvent.PLAYBACK_ENDED, responseId }),
  onCancelled: responseId => send({ type: GatewayClientEvent.PLAYBACK_CANCELLED, responseId }),
  onIdle: () => bridge.onPlaybackIdle(),
})

bridge = createBridge({
  send, emit, playback, duplex, startMuted,
  request: (type, payload) => client.request(type, payload),
  setCapture: enabled => audio?.setCaptureEnabled(enabled),
})

// UI data layer: sessions, history, typed prompts and Settings for the QML panel.
// Typed text and voice share this one connection, so a typed message can never
// take the microphone away from the always-on voice session.
const settingsCatalogs = {
  // 'acp' needs an extra command configured by hand, so it is not offered as a one-click choice.
  agents: backendDefinitions().filter(d => d.id !== 'acp').map(d => ({ id: d.id, label: d.label })),
  providers: realtimeProviderNames().map(id => {
    const definition = realtimeProviderDefinition(id)
    return { id, label: definition.label, aliases: definition.aliases }
  }),
  defaultProvider: DEFAULT_REALTIME_PROVIDER,
}
const current = await readSettings({ catalogs: settingsCatalogs }).catch(() => null)
const adapter = createUiAdapter({
  emit,
  sendText: text => bridge.command({ cmd: 'text', text }),
  interrupt: () => bridge.command({ cmd: 'interrupt' }),
  cancelTask: taskId => client.request('task.cancel', { task_id: taskId }),
  model: current && current.agent !== 'none' ? current.agent : (current?.provider ?? null),
  stateDir: process.env.PASSIST_SESSIONS_DIR || undefined, // default: ~/.local/state/passist/sessions
  initialSessionId: await readActiveSession(join(homedir(), '.local', 'state', 'passist', 'active-session.json')),
  // The Gateway keeps one voice history per sessionId. Following the panel's session keeps a new
  // conversation clean, and brings back only that conversation's context when an old one is reopened.
  onSessionChange: sessionId => { bridge.status('connecting'); connect(sessionId) },
  settings: { catalogs: settingsCatalogs },
})

if (!noAudio) {
  try {
    audio = await startPortAudioVoiceIO({
      captureSampleRate: await inputSampleRate(),
      duplexMode: duplex,
      python: resolveAudioPython(),
      onAudio: chunk => bridge.onMicAudio(chunk),
      onPlaybackStarted: id => playback.started(id),
      onPlaybackEnded: id => playback.ended(id),
      onError: fail,
      onExit: ({ code, signal }) => { audio = null; fail(`audio helper exited: ${code ?? signal}`) },
    })
    audio.setCaptureEnabled(false)
  } catch (error) {
    fail(`audio unavailable (${error.message}); continuing without mic/speaker`)
  }
}

const clientInstanceId = `passist-${randomUUID()}`

/** (Re)connects to the Gateway as `sessionId`. Callbacks of a replaced connection are ignored. */
function connect(sessionId) {
  const previous = client
  client = null // anything the old connection still reports (even while stopping) is ignored
  previous?.stop()
  const url = new URL(wsUrl)
  url.searchParams.set('sessionId', sessionId)
  const instance = new GatewayClient({
    url: url.toString(),
    createSocket: target => new WebSocket(target),
    clientType: 'desktop',
    clientVersion: '1.0.0',
    clientInstanceId,
    clientLabel: 'Passist',
    takeover: true,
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
    configure: { voiceEnabled: !textOnly, inputEnabled: true, outputEnabled: true, textOnly },
    onStatus: status => {
      if (client !== instance) return
      bridge.status(status.state, status.error ? { error: String(status.error.message || status.error.type || status.error) } : {})
    },
    onEvent: event => {
      if (client !== instance) return
      trace.gateway(event)
      bridge.onEvent(event)
      if (event.type !== GatewayServerEvent.AUDIO_DELTA && event.type !== GatewayServerEvent.AUDIO_DONE) adapter.onGatewayEvent(event)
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
  client.stop()
  playback.close()
  audio?.close()
  process.exit(0)
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
