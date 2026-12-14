// Local streaming TTS client for passist-s2s:
// Converts synthesized speech into 24 kHz mono s16le PCM frames using:
// 1. HTTP OpenAI-compatible /v1/audio/speech (Kokoro / Piper / external TTS) when PASSIST_TTS_URL is set
// 2. Local `ptts` (Gradium Phonon 31M) CLI subprocess
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { decodeWav, resamplePcm16Mono } from './audio-codec.mjs'

const execFileAsync = promisify(execFile)
const TARGET_RATE = 24000

export function createTtsClient({
  ttsUrl = process.env.PASSIST_TTS_URL || '',
  ttsModel = process.env.PASSIST_TTS_MODEL || 'kokoro',
  ttsVoice = process.env.PASSIST_TTS_VOICE || '',
  pttsBin = process.env.PASSIST_PTTS_BIN || 'ptts',
  pttsDevice = process.env.PASSIST_PTTS_DEVICE || 'auto',
  pttsLang = process.env.PASSIST_PTTS_LANG || 'en',
  fetchImpl = fetch,
  execImpl = execFileAsync,
} = {}) {
  async function synthHttp(text, signal) {
    const res = await fetchImpl(`${ttsUrl.replace(/\/+$/, '')}/v1/audio/speech`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: ttsModel,
        input: text,
        ...(ttsVoice ? { voice: ttsVoice } : {}),
        response_format: 'wav',
      }),
      signal,
    })
    if (!res.ok) throw new Error(`TTS HTTP ${res.status}`)
    const buf = Buffer.from(await res.arrayBuffer())
    const { pcm, sampleRate } = decodeWav(buf)
    return resamplePcm16Mono(pcm, sampleRate, TARGET_RATE)
  }

  async function synthPtts(text, signal) {
    const outPath = join(tmpdir(), `passist-s2s-tts-${randomUUID()}.wav`)
    const args = ['--lang', pttsLang, '--device', pttsDevice, '--output', outPath]
    if (ttsVoice) args.push('--voice', ttsVoice)
    args.push(text)
    try {
      await execImpl(pttsBin, args, { signal, timeout: 25_000 })
      const wav = await readFile(outPath)
      const { pcm, sampleRate } = decodeWav(wav)
      return resamplePcm16Mono(pcm, sampleRate, TARGET_RATE)
    } finally {
      await unlink(outPath).catch(() => {})
    }
  }

  return {
    async synthesize(text, { signal } = {}) {
      const clean = String(text || '').trim()
      if (!clean) return Buffer.alloc(0)
      if (ttsUrl) {
        try {
          return await synthHttp(clean, signal)
        } catch (error) {
          if (signal?.aborted) throw error
        }
      }
      return synthPtts(clean, signal)
    },
  }
}
