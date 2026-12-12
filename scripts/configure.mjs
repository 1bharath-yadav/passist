#!/usr/bin/env node
// Idempotently applies Passist's settings to QAA's user config (~/.config/qwaudio/config.env).
// Only the managed block below is touched; everything else (keys, provider) is left as-is.
// Also installs config/ASSISTANT.md (backing up a different existing one) and puts
// glint-cli on PATH so the voice model can run it through its shell tool.
// Usage: node scripts/configure.mjs [--glint-cli /path/to/glint/cli/glint.js]
import { existsSync, readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installInstructions, qwaudioDir } from '../src/memory/index.mjs'
import { linkCli } from '../src/tools/index.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dir = qwaudioDir()
const file = resolve(dir, 'config.env')
const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined }
const glintCli = resolve(arg('--glint-cli') || process.env.GLINT_CLI || resolve(homedir(), 'projects/glint/cli/glint.js'))

const BEGIN = '# >>> passist (managed by scripts/configure.mjs) >>>'
const END = '# <<< passist <<<'
const block = [
  BEGIN,
  'PASSIST_FEED_INTERVAL_MS=5000',
  END,
].join('\n')

mkdirSync(dir, { recursive: true })
let text = existsSync(file) ? readFileSync(file, 'utf8') : ''
const backup = `${file}.backup-before-passist`
if (text && !existsSync(backup)) copyFileSync(file, backup)

// Drop the previous managed block, and any un-managed duplicates of the keys we own.
text = text.replace(new RegExp(`\\n*${BEGIN.replace(/[()>]/g, '\\$&')}[\\s\\S]*?${END}\\n?`), '\n')
for (const key of ['GLINT_MCP', 'PASSIST_FEED_INTERVAL_MS']) {
  text = text.replace(new RegExp(`^${key}=.*\\n?`, 'm'), '')
}
// Passist no longer ships an MCP config (Glint is a CLI now); drop the pointer it used to write.
text = text.replace(/^QWEN_AUDIO_FRONTEND_MCP_CONFIG=.*\/config\/frontend-mcp\.json\s*\n?/m, '')
writeFileSync(file, `${text.trimEnd()}\n\n${block}\n`)

const instructions = await installInstructions({ source: resolve(root, 'config/ASSISTANT.md'), target: resolve(dir, 'ASSISTANT.md') })
if (instructions.status === 'installed') console.log(`installed ASSISTANT.md${instructions.backup ? ` (previous saved as ${instructions.backup})` : ''}`)
// The shell tool's description points the voice model at this file before it draws anything.
const guide = await installInstructions({ source: resolve(root, 'config/glint-guide.md'), target: resolve(dir, 'glint-guide.md') })
if (guide.status === 'installed') console.log('installed glint-guide.md')

const glintLink = await linkCli({ source: glintCli, binDir: resolve(homedir(), '.local/bin'), name: 'glint-cli' })
if (glintLink.status === 'linked') console.log(`linked glint-cli -> ${glintCli}`)
else if (glintLink.status === 'exists') console.warn(`note: ${glintLink.target} already exists; left as is`)
else if (glintLink.status === 'missing') console.warn(`note: glint-cli not found at ${glintCli}; skipped (pass --glint-cli to set it)`)
const configuredProvider = String(process.env.QWEN_AUDIO_REALTIME_PROVIDER
  || text.match(/^\s*QWEN_AUDIO_REALTIME_PROVIDER\s*=\s*([^\s#]+)/m)?.[1]
  || 'google').trim().toLowerCase()
const isSet = k => new RegExp(`^${k}=\\S`, 'm').test(text) || Boolean(process.env[k])
const missing = ['AGENT_PROTOCOL'].filter(k => !isSet(k))
const googleKeys = ['QWEN_AUDIO_REALTIME_API_KEY', 'GOOGLE_API_KEY', 'GEMINI_API_KEY']
if (['google', 'google-live', 'gemini-live'].includes(configuredProvider) && !googleKeys.some(isSet)) missing.unshift(googleKeys[0])
console.log(`configured ${file}${missing.length ? `\nstill missing: ${missing.join(', ')}` : ''}`)
