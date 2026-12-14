// Local speech-to-text client for passist-s2s:
// 1. whisper-server HTTP (/inference) if configured/reachable
// 2. whisper-cli subprocess if PASSIST_WHISPER_MODEL exists
// 3. Ollama multimodal chat (/api/chat with audio base64) fallback for gemma4:e2b / lfm3-omni
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { encodeWav } from './audio-codec.mjs'

const execFileAsync = promisify(execFile)

export function createSttClient({
  whisperUrl = process.env.PASSIST_WHISPER_URL || 'http://127.0.0.1:8080',
  whisperModel = process.env.PASSIST_WHISPER_MODEL || '',
  ollamaUrl = process.env.PASSIST_OLLAMA_URL || 'http://127.0.0.1:11434',
  ollamaModel = process.env.PASSIST_S2S_STT_MODEL || process.env.PASSIST_S2S_MODEL || 'gemma4:e2b',
  fetchImpl = fetch,
  execImpl = execFileAsync,
} = {}) {
  async function transcribeWithWhisperServer(wavBuffer, signal) {
    const form = new FormData()
    form.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'speech.wav')
    form.append('response_format', 'json')
    const res = await fetchImpl(`${whisperUrl.replace(/\/+$/, '')}/inference`, {
      method: 'POST',
      body: form,
      signal,
    })
    if (!res.ok) throw new Error(`whisper-server HTTP ${res.status}`)
    const data = await res.json()
    return String(data?.text || '').trim()
  }

  async function transcribeWithWhisperCli(wavBuffer, signal) {
    const tmpWav = join(tmpdir(), `passist-stt-${randomUUID()}.wav`)
    await writeFile(tmpWav, wavBuffer, { mode: 0o600 })
    try {
      const { stdout } = await execImpl('whisper-cli', ['-m', whisperModel, '-f', tmpWav, '--no-timestamps', '-nt'], {
        signal,
        timeout: 30_000,
      })
      return String(stdout || '').trim()
    } finally {
      await unlink(tmpWav).catch(() => {})
    }
  }

  async function transcribeWithOllamaAudio(wavBuffer, signal) {
    const res = await fetchImpl(`${ollamaUrl.replace(/\/+$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: ollamaModel,
        stream: false,
        think: false,
        messages: [
          {
            role: 'user',
            content: 'Transcribe the spoken user audio verbatim. Output only the transcript text, with no extra commentary. If there is no speech, output empty.',
            images: [],
            audio: [wavBuffer.toString('base64')],
          },
        ],
      }),
      signal,
    })
    if (!res.ok) throw new Error(`Ollama STT HTTP ${res.status}`)
    const data = await res.json()
    return String(data?.message?.content || '').trim()
  }

  return {
    async transcribe(pcmBuffer, { sampleRate = 16000, signal } = {}) {
      if (!pcmBuffer?.length) return ''
      const wav = encodeWav(pcmBuffer, sampleRate, 1)
      if (whisperUrl) {
        try {
          return await transcribeWithWhisperServer(wav, signal)
        } catch (error) {
          if (signal?.aborted) throw error
        }
      }
      if (whisperModel && existsSync(whisperModel)) {
        try {
          return await transcribeWithWhisperCli(wav, signal)
        } catch (error) {
          if (signal?.aborted) throw error
        }
      }
      return transcribeWithOllamaAudio(wav, signal)
    },
  }
}
