#!/usr/bin/env node
// Idempotently applies Passist's settings to ~/.config/qwaudio/config.env and installs
// instructions/glint-cli. Also serves `setup`, `doctor`, and `models` CLI subcommands.
import { chmodSync, existsSync, readFileSync, copyFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installInstructions, qwaudioDir } from '../src/memory/index.mjs'
import { linkCli } from '../src/tools/index.mjs'
import { parseCliArgs, runDoctor, runModels, runSetupWizard } from './lib/cli-ops.mjs'

function writeAtomic0600(target, content) {
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, content, { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, target)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function applyBaseConfig(flags = {}) {
  const dir = qwaudioDir()
  const file = resolve(dir, 'config.env')
  const glintCli = resolve(String(flags['glint-cli'] || process.env.GLINT_CLI || resolve(homedir(), 'projects/glint/cli/glint.js')))

  const BEGIN = '# >>> passist (managed by scripts/configure.mjs) >>>'
  const END = '# <<< passist <<<'
  const block = [
    BEGIN,
    'PASSIST_FEED_INTERVAL_MS=5000',
    END,
  ].join('\n')

  mkdirSync(dir, { recursive: true, mode: 0o700 })
  let text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const backup = `${file}.backup-before-passist`
  if (text && !existsSync(backup)) copyFileSync(file, backup)

  text = text.replace(new RegExp(`\\n*${BEGIN.replace(/[()>]/g, '\\$&')}[\\s\\S]*?${END}\\n?`), '\n')
  for (const key of ['GLINT_MCP', 'PASSIST_FEED_INTERVAL_MS']) {
    text = text.replace(new RegExp(`^${key}=.*\\n?`, 'm'), '')
  }
  text = text.replace(/^QWEN_AUDIO_FRONTEND_MCP_CONFIG=.*\/config\/frontend-mcp\.json\s*\n?/m, '')
  writeAtomic0600(file, `${text.trimEnd()}\n\n${block}\n`)

  const instructions = await installInstructions({ source: resolve(root, 'config/ASSISTANT.md'), target: resolve(dir, 'ASSISTANT.md') })
  if (instructions.status === 'installed') console.log(`installed ASSISTANT.md${instructions.backup ? ` (previous saved as ${instructions.backup})` : ''}`)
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
}

const { sub, flags, positionals } = parseCliArgs(process.argv.slice(2))
const mode = sub || (flags.doctor ? 'doctor' : flags.models ? 'models' : flags.setup ? 'setup' : '')

if (mode === 'doctor') {
  await runDoctor({ json: Boolean(flags.json) })
} else if (mode === 'models') {
  await runModels({ action: positionals[0] || 'list', target: positionals[1] || '', json: Boolean(flags.json) })
} else if (mode === 'setup') {
  await runSetupWizard({ flags })
  await applyBaseConfig(flags)
} else {
  await applyBaseConfig(flags)
}
