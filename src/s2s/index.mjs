// Public entrypoint and standalone systemd CLI for Passist local S2S bridge.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { qwaudioDir } from '../memory/index.mjs'
import { SentenceChunker, sanitizeSpokenText } from './chunker.mjs'
import { decodeWav, encodeWav, mixToMono, pcmRms, resamplePcm16Mono } from './audio-codec.mjs'
import { gaItemToMessages, makeId, normalizeGaTools, streamOllamaChat } from './protocol.mjs'
import { createS2SServer } from './server.mjs'
import { createSttClient } from './stt.mjs'
import { createTtsClient } from './tts.mjs'
import { createVad } from './vad.mjs'

function loadEnvDefaults() {
  const envFile = join(qwaudioDir(), 'config.env')
  if (!existsSync(envFile)) return
  for (const raw of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    let val = line.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    if (key && process.env[key] === undefined) process.env[key] = val
  }
}

export {
  SentenceChunker,
  createS2SServer,
  createSttClient,
  createTtsClient,
  createVad,
  decodeWav,
  encodeWav,
  gaItemToMessages,
  makeId,
  mixToMono,
  normalizeGaTools,
  pcmRms,
  resamplePcm16Mono,
  sanitizeSpokenText,
  streamOllamaChat,
}

function parseUrlHostPort(rawUrl) {
  if (!rawUrl) return {}
  try {
    const parsed = new URL(rawUrl)
    return {
      host: parsed.hostname || undefined,
      port: parsed.port ? Number(parsed.port) : undefined,
      path: parsed.pathname || undefined,
    }
  } catch {
    return {}
  }
}

export async function runCli(argv = process.argv.slice(2)) {
  loadEnvDefaults()
  const fromEnvUrl = parseUrlHostPort(process.env.SPEECH_TO_SPEECH_REALTIME_URL)
  const opts = {
    host: process.env.PASSIST_S2S_HOST || fromEnvUrl.host || '127.0.0.1',
    port: Number(process.env.PASSIST_S2S_PORT || fromEnvUrl.port || 8765),
    path: fromEnvUrl.path || '/v1/realtime',
    model: process.env.PASSIST_S2S_MODEL || 'gemma4:e2b',
    log: msg => console.error(`[passist-s2s] ${msg}`),
  }
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--host' && argv[i + 1]) opts.host = argv[++i]
    else if (argv[i] === '--port' && argv[i + 1]) opts.port = Number(argv[++i])
    else if (argv[i] === '--model' && argv[i + 1]) opts.model = argv[++i]
  }
  const server = createS2SServer(opts)
  const bound = await server.start()
  console.error(`[passist-s2s] listening on ws://${bound.host}:${bound.port}${bound.path} (model=${opts.model})`)
  const shutdown = async () => {
    await server.stop()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch(err => {
    console.error(`[passist-s2s] fatal: ${err?.stack || err}`)
    process.exit(1)
  })
}
