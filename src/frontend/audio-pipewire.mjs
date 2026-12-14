// PipeWire full-duplex audio worker supervisor.
// Replaces QAA's portaudio-voice-io with PipeWire WebRTC AEC + media ducking +
// instant barge-in and bounded worker auto-restart on crash.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const WORKER_PATH = fileURLToPath(new URL('./pipewire-audio.py', import.meta.url))
const PLAYBACK_SAMPLE_RATE = 24000

export async function startPipeWireVoiceIO({
  captureSampleRate = 16000,
  duplexMode = 'full',
  onAudio,
  onPlaybackStarted,
  onPlaybackEnded,
  onBargeIn,
  onError,
  onExit,
  spawnImpl = spawn,
  python = process.env.PYTHON || 'python3',
} = {}) {
  const child = spawnImpl(
    python,
    [
      WORKER_PATH,
      '--capture-rate',
      String(captureSampleRate || 16000),
      '--playback-rate',
      String(PLAYBACK_SAMPLE_RATE),
      '--mode',
      duplexMode === 'half' ? 'half' : 'full',
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  )

  let stdout = ''
  let stderr = ''
  let ready = false
  let closed = false
  let exited = false
  let settleReady
  let rejectReady
  const readyPromise = new Promise((res, rej) => { settleReady = res; rejectReady = rej })

  const timeout = setTimeout(() => {
    if (ready) return
    child.kill()
    rejectReady(new Error('PipeWire audio worker startup timed out.'))
  }, 5000)

  const failStartup = error => {
    if (ready) {
      onError?.(error.message)
      return
    }
    clearTimeout(timeout)
    rejectReady(error)
  }

  const handleLine = line => {
    if (!line.trim()) return
    let event
    try { event = JSON.parse(line) } catch { return }
    if (event.type === 'ready') {
      ready = true
      clearTimeout(timeout)
      settleReady(event)
    } else if (event.type === 'audio' && event.audio) {
      onAudio?.(Buffer.from(event.audio, 'base64'))
    } else if (event.type === 'playback.started' && event.responseId) {
      onPlaybackStarted?.(String(event.responseId))
    } else if (event.type === 'playback.ended' && event.responseId) {
      onPlaybackEnded?.(String(event.responseId))
    } else if (event.type === 'barge_in') {
      onBargeIn?.(event)
    } else if (event.type === 'error' && event.message) {
      onError?.(String(event.message))
    }
  }

  child.stdout.on('data', chunk => {
    stdout += chunk.toString()
    let nl
    while ((nl = stdout.indexOf('\n')) >= 0) {
      const line = stdout.slice(0, nl)
      stdout = stdout.slice(nl + 1)
      handleLine(line)
    }
  })
  child.stderr.on('data', chunk => { stderr += chunk.toString() })
  child.stdin.on('error', error => {
    if (ready && !closed) onError?.(`PipeWire audio transport error: ${error.message}`)
  })
  child.once('error', error => {
    failStartup(new Error(`Unable to start PipeWire audio worker: ${error.message}`))
  })
  child.once('exit', (code, signal) => {
    exited = true
    clearTimeout(timeout)
    if (!ready) {
      failStartup(new Error(stderr.trim() || `PipeWire audio worker exited during startup (${code ?? signal ?? 'unknown'})`))
      return
    }
    if (!closed) onExit?.({ code, signal })
  })

  await readyPromise

  const send = payload => {
    if (closed || child.stdin.destroyed || !child.stdin.writable) return false
    try {
      child.stdin.write(`${JSON.stringify(payload)}\n`)
      return true
    } catch (error) {
      onError?.(`PipeWire audio transport error: ${error.message}`)
      return false
    }
  }

  return {
    setCaptureEnabled(enabled) {
      send({ type: 'capture', enabled: Boolean(enabled) })
    },
    configure({ captureRate, duplex } = {}) {
      send({ type: 'configure', ...(captureRate ? { captureRate } : {}), ...(duplex ? { duplex } : {}) })
    },
    write(buffer, sampleRate = PLAYBACK_SAMPLE_RATE, responseId = '') {
      if (Number(sampleRate) !== PLAYBACK_SAMPLE_RATE) {
        onError?.(`PipeWire worker expects ${PLAYBACK_SAMPLE_RATE} Hz audio.`)
        return false
      }
      return send({ type: 'play', audio: Buffer.from(buffer).toString('base64'), responseId })
    },
    done(responseId) {
      return send({ type: 'done', responseId })
    },
    clear() {
      send({ type: 'clear' })
    },
    close() {
      if (closed) return
      send({ type: 'close' })
      closed = true
      const timer = setTimeout(() => { if (!exited && !child.killed) child.kill('SIGTERM') }, 1000)
      timer.unref?.()
    },
  }
}

/**
 * Supervises audio worker startup and bounded crash recovery (up to 5 restarts
 * inside 30s) while keeping capture rate and mute state synchronized.
 */
export async function createSupervisedAudio({
  startWorker = startPipeWireVoiceIO,
  captureSampleRate = 16000,
  duplexMode = 'full',
  python,
  onAudio,
  onPlaybackStarted,
  onPlaybackEnded,
  onBargeIn,
  onError,
  onStatus,
  maxRestarts = 5,
  windowMs = 30_000,
  now = Date.now,
} = {}) {
  let worker = null
  let closed = false
  let captureEnabled = false
  let rate = captureSampleRate
  let duplex = duplexMode
  let restartTimer = null
  const crashTimes = []

  const launch = async () => {
    if (closed) return null
    const next = await startWorker({
      captureSampleRate: rate,
      duplexMode: duplex,
      python,
      onAudio,
      onPlaybackStarted,
      onPlaybackEnded,
      onBargeIn,
      onError,
      onExit: info => {
        if (closed) return
        worker = null
        onStatus?.({ alive: false, reason: `audio helper exited: ${info?.code ?? info?.signal ?? 'unknown'}` })
        const t = now()
        while (crashTimes.length && t - crashTimes[0] > windowMs) crashTimes.shift()
        crashTimes.push(t)
        if (crashTimes.length > maxRestarts) {
          onError?.(`Audio worker stopped after ${maxRestarts} restarts; reload or check PipeWire.`)
          return
        }
        const delayMs = Math.min(5000, 300 * Math.pow(2, crashTimes.length - 1))
        clearTimeout(restartTimer)
        restartTimer = setTimeout(() => {
          launch().catch(err => onError?.(`Audio recovery failed: ${err.message}`))
        }, delayMs)
        restartTimer.unref?.()
      },
    })
    if (closed) {
      next.close()
      return null
    }
    worker = next
    worker.setCaptureEnabled(captureEnabled)
    onStatus?.({ alive: true })
    return worker
  }

  await launch()

  return {
    isAlive: () => Boolean(worker),
    setCaptureEnabled(enabled) {
      captureEnabled = Boolean(enabled)
      worker?.setCaptureEnabled(captureEnabled)
    },
    configure({ captureRate: nextRate, duplex: nextDuplex } = {}) {
      if (nextRate) rate = nextRate
      if (nextDuplex) duplex = nextDuplex
      worker?.configure?.({ captureRate: rate, duplex })
    },
    write: (...args) => (worker ? worker.write(...args) : false),
    done: id => (worker ? worker.done(id) : false),
    clear: () => worker?.clear(),
    close() {
      closed = true
      clearTimeout(restartTimer)
      worker?.close()
      worker = null
    },
  }
}
