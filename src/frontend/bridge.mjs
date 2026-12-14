// Pure client logic: Gateway events <-> speaker/mic gating <-> JSON-line output.
// Separates Gateway WebSocket state, upstream realtime voice state, audio worker
// readiness, and mic mute state instead of conflating them onto one channel.
import { GatewayClientProtocolEvent } from '../../vendor/qwen-audio-agent/shared/protocol/gateway-client-protocol.mjs'
import { GatewayClientEvent, GatewayServerEvent } from '../../vendor/qwen-audio-agent/shared/protocol/realtime-events.mjs'

const OUTPUT_RATE = 24000
const DEFAULT_LINGER_MS = 90_000

/**
 * @param {object} io
 * @param {(event: object) => boolean} io.send
 * @param {(request: string, payload?: object) => Promise<object>} io.request
 * @param {(line: object) => void} io.emit
 * @param {object} io.playback
 * @param {(enabled: boolean) => void} io.setCapture
 * @param {'half'|'full'} [io.duplex]
 * @param {boolean} [io.startMuted]
 * @param {() => void} [io.onVoiceRetry]
 * @param {number} [io.lingerMs]
 */
export function createBridge({
  send,
  request,
  emit,
  playback,
  setCapture,
  duplex = 'half',
  startMuted = false,
  onVoiceRetry,
  lingerMs = DEFAULT_LINGER_MS,
}) {
  let muted = startMuted
  let outputMuted = startMuted
  let captureEnabled = false
  let voiceReady = false
  let gatewayConnected = false
  let voiceState = 'idle'
  let voiceError = ''
  let pttActive = false
  let lingerTimer = null
  const queued = []
  const MAX_QUEUED = 20
  const half = duplex !== 'full'
  const discarded = new Set()

  const clearLinger = () => {
    if (lingerTimer) {
      clearTimeout(lingerTimer)
      lingerTimer = null
    }
  }

  const scheduleLinger = () => {
    clearLinger()
    if (!lingerMs || lingerMs <= 0 || !GatewayClientEvent.UNMUTE) return
    lingerTimer = setTimeout(() => {
      lingerTimer = null
      if (muted && gatewayConnected && voiceReady) {
        send({ type: GatewayClientEvent.MUTE })
        outputMuted = true
        voiceReady = false
        voiceState = 'idle'
        emitVoiceStatus()
      }
    }, lingerMs)
    lingerTimer.unref?.()
  }

  const flush = () => {
    while ((voiceReady || (gatewayConnected && !isVoiceBlocked())) && queued.length) {
      if (send(queued.shift()) === false) break
    }
  }

  const isVoiceBlocked = () => voiceState === 'unavailable' || voiceState === 'circuit_open'

  const emitVoiceStatus = () => {
    emit({
      kind: 'voice_status',
      gatewayConnected,
      voiceReady,
      voiceState,
      voiceError,
      muted,
      pttActive,
    })
  }

  const capture = enabled => {
    const next = enabled && !muted
    if (next === captureEnabled) return
    captureEnabled = next
    setCapture(next)
  }

  // Voice off drops audio while preserving transcript receipts so QAA does not
  // withhold text responses while muted.
  const discard = responseId => {
    if (discarded.has(responseId)) return
    discarded.add(responseId)
    send({ type: GatewayClientEvent.PLAYBACK_STARTED, responseId })
  }

  const setVoice = (off, { interrupt = true, silenceOutput = true } = {}) => {
    muted = off
    if (off) {
      clearLinger()
      captureEnabled = false
      setCapture(false)
      if (silenceOutput) outputMuted = true
      if (interrupt) {
        playback.clear('voice_off')
        send({ type: GatewayClientEvent.INTERRUPT })
      }
      send({ type: GatewayClientEvent.INPUT_MUTE })
      emit({ kind: 'status', state: 'muted', silenceOutput })
      scheduleLinger()
    } else {
      clearLinger()
      outputMuted = false
      discarded.clear()
      if (isVoiceBlocked()) onVoiceRetry?.()
      if (!voiceReady && gatewayConnected && GatewayClientEvent.UNMUTE) {
        voiceState = 'connecting'
        send({ type: GatewayClientEvent.UNMUTE })
      }
      send({ type: GatewayClientEvent.INPUT_UNMUTE })
      if (voiceReady) capture(true)
      emit({ kind: 'status', state: 'unmuted' })
    }
    emitVoiceStatus()
  }

  return {
    isVoiceReady: () => voiceReady,
    isGatewayConnected: () => gatewayConnected,
    isVoiceBlocked,
    isMuted: () => muted,
    state: () => ({ gatewayConnected, voiceReady, voiceState, voiceError, muted, pttActive }),

    onEvent(event) {
      switch (event.type) {
        case GatewayServerEvent.VOICE_READY:
          voiceReady = true
          voiceState = 'ready'
          voiceError = ''
          flush()
          capture(true)
          emitVoiceStatus()
          break
        case GatewayServerEvent.VOICE_CONNECTION: {
          const rawState = String(event.state || '').toLowerCase()
          const msg = String(event.message || '').trim()
          if (rawState === 'unavailable' || rawState === 'failed') {
            voiceReady = false
            voiceError = msg
            voiceState = /circuit open|api key|update your credentials/i.test(msg) ? 'circuit_open' : 'unavailable'
            capture(false)
            if (!muted || !outputMuted) {
              muted = true
              outputMuted = true
              emit({ kind: 'status', state: 'muted', reason: msg || 'Voice unavailable' })
            }
          } else if (rawState === 'connecting' || rawState === 'connected') {
            voiceState = rawState
            voiceError = ''
          } else if (rawState === 'disconnected') {
            voiceReady = false
            voiceState = 'idle'
            capture(false)
          }
          emitVoiceStatus()
          break
        }
        case GatewayServerEvent.PLAYBACK_CLEAR:
          playback.clear(event.reason || '')
          if (half) capture(true)
          break
        case GatewayServerEvent.AUDIO_DELTA:
          if (outputMuted) { discard(event.responseId); return }
          if (half) capture(false)
          playback.write(event.audio, Number(event.sampleRate) || OUTPUT_RATE, event.responseId)
          return
        case GatewayServerEvent.AUDIO_DONE:
          if (discarded.delete(event.responseId)) send({ type: GatewayClientEvent.PLAYBACK_ENDED, responseId: event.responseId })
          else playback.done(event.responseId)
          return
        default:
      }
      emit({ kind: 'event', event })
    },

    onMicAudio(chunk) {
      if (muted || !captureEnabled) return
      send({ type: GatewayClientProtocolEvent.INPUT_AUDIO_APPEND, audio: chunk.toString('base64') })
    },

    onPlaybackIdle() {
      if (half) capture(true)
    },

    status(state, detail = {}) {
      gatewayConnected = state === 'ready' || state === 'connected'
      if (state !== 'ready') {
        voiceReady = false
        capture(false)
      }
      if (state === 'connecting') {
        voiceState = 'idle'
        voiceError = ''
      }
      if (['unavailable', 'disconnected', 'failed'].includes(state)) {
        gatewayConnected = false
        voiceReady = false
        voiceState = 'idle'
        if (state === 'disconnected') voiceError = ''
        clearLinger()
        emit({ kind: 'status', state: 'offline', ...detail })
        emitVoiceStatus()
        return
      }
      if (gatewayConnected && !isVoiceBlocked()) flush()
      emit({ kind: 'status', state, ...detail })
      emitVoiceStatus()
    },

    async command(cmd) {
      switch (cmd?.cmd) {
        case 'text': {
          const text = String(cmd.text || '').trim()
          if (!text) return true
          const event = { type: GatewayClientEvent.INPUT_MESSAGE, parts: [{ type: 'text', text }] }
          if (voiceReady || (gatewayConnected && !isVoiceBlocked())) return send(event)
          if (gatewayConnected && isVoiceBlocked()) return false
          if (queued.length >= MAX_QUEUED) queued.shift()
          queued.push(event)
          emit({ kind: 'status', state: 'queued', pending: queued.length })
          return true
        }
        case 'mute':
          pttActive = false
          setVoice(cmd.on === 'toggle' ? !muted : cmd.on !== false)
          return true
        case 'ptt': {
          const active = cmd.active === 'toggle' ? !pttActive : cmd.active !== false
          if (active) {
            pttActive = true
            if (muted) setVoice(false)
            else emitVoiceStatus()
          } else {
            pttActive = false
            setVoice(true, { interrupt: false, silenceOutput: false })
          }
          emit({ kind: 'status', state: 'ptt', active: pttActive })
          return true
        }
        case 'interrupt':
          playback.clear('user_interruption')
          return send({ type: GatewayClientEvent.INTERRUPT })
        case 'send':
          return send(cmd.event)
        case 'request': {
          try {
            const result = await request(cmd.type, cmd.payload)
            emit({ kind: 'result', id: cmd.id ?? null, result })
          } catch (error) {
            emit({ kind: 'result', id: cmd.id ?? null, error: String(error?.message || error) })
          }
          return true
        }
        default:
          return false
      }
    },

    dispose() {
      clearLinger()
    },
  }
}
