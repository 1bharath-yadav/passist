// CLI operations for `scripts/configure.mjs` and `bin/passist-ctl`:
// doctor diagnostics, model listing/pulling/selection, and local/cloud voice setup.
import { spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import {
  LOCAL_S2S_MODELS,
  CLOUD_VOICE_MODELS,
  probeEnvironment,
  readIntelligenceSettings,
  writeIntelligenceSettings,
} from '../../src/agent/index.mjs'

export function parseCliArgs(argv = []) {
  const args = [...argv]
  const sub = args[0] && !args[0].startsWith('-') ? args.shift() : ''
  const flags = {}
  const positionals = []
  for (let i = 0; i < args.length; i += 1) {
    const cur = args[i]
    if (cur.startsWith('--')) {
      const key = cur.slice(2)
      const next = args[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next
        i += 1
      } else {
        flags[key] = true
      }
    } else {
      positionals.push(cur)
    }
  }
  return { sub, flags, positionals }
}

export async function runDoctor({ json = false, env } = {}) {
  const probe = await probeEnvironment({ env })
  const settings = await readIntelligenceSettings()
  const availableAgents = Object.entries(probe.agents || {})
    .filter(([, info]) => info?.installed)
    .map(([id]) => id)

  const checks = [
    { name: 'gateway', ok: Boolean(probe.gateway?.reachable), detail: probe.gateway?.reachable ? 'http://127.0.0.1:3101 healthy' : 'http://127.0.0.1:3101 offline' },
    { name: 'voice_provider', ok: settings.geminiLive || Boolean(probe.s2s?.reachable), detail: `${settings.provider} (${settings.voiceModel || 'default'})` },
    { name: 's2s_bridge', ok: Boolean(probe.s2s?.reachable), detail: probe.s2s?.reachable ? `${probe.s2s.url} listening` : `${probe.s2s?.url || '127.0.0.1:8765'} offline` },
    { name: 'ollama', ok: Boolean(probe.ollama?.reachable), detail: probe.ollama?.reachable ? `${probe.ollama.models.length} model(s): ${probe.ollama.models.join(', ') || 'none'}` : 'http://127.0.0.1:11434 offline' },
    { name: 'pipewire_audio', ok: Boolean(probe.audio?.pipewire), detail: `pipewire=${Boolean(probe.audio?.pipewire)} aec=${Boolean(probe.audio?.aecSupported)}` },
    { name: 'local_tts', ok: Boolean(probe.speech?.ptts), detail: `ptts=${Boolean(probe.speech?.ptts)}` },
    { name: 'local_stt', ok: Boolean(probe.speech?.whisperServer || probe.speech?.whisperCli || probe.ollama?.models?.length), detail: `whisper-server=${Boolean(probe.speech?.whisperServer)} whisper-cli=${Boolean(probe.speech?.whisperCli)}` },
    { name: 'agent_backend', ok: settings.agent === 'none' || availableAgents.includes(settings.agent), detail: `${settings.agent} (available: ${availableAgents.join(', ') || 'none'})` },
  ]
  const report = { ok: checks[4].ok && checks[1].ok, settings, probe, checks }
  if (json) {
    console.log(JSON.stringify(report, null, 2))
    return report
  }
  console.log('Passist Doctor\n')
  console.log(`Provider: ${settings.provider}  Voice model: ${settings.voiceModel || '(default)'}`)
  console.log(`Agent: ${settings.agent}  Mode: ${settings.permissionMode}  Tools: ${settings.toolsEnabled ? 'on' : 'off'}  HUD: ${settings.voiceHud ? 'on' : 'off'}\n`)
  for (const item of checks) {
    console.log(`[${item.ok ? 'OK' : 'WARN'}] ${item.name.padEnd(15)} ${item.detail}`)
  }
  return report
}

export async function runModels({ action = 'list', target = '', json = false } = {}) {
  if (action === 'pull') {
    if (!target) throw new Error('Usage: passist-ctl models pull <model>')
    const res = spawnSync('ollama', ['pull', target], { stdio: 'inherit' })
    if (res.status !== 0) throw new Error(`ollama pull ${target} failed (${res.status})`)
    return { pulled: target }
  }
  if (action === 'use') {
    if (!target) throw new Error('Usage: passist-ctl models use <model>')
    const cloudMatch = CLOUD_VOICE_MODELS.find(m => m.id === target || m.provider === target)
    const patch = cloudMatch
      ? {
          provider: cloudMatch.provider,
          geminiLive: cloudMatch.provider === 'google',
          voiceModel: cloudMatch.provider === target ? cloudMatch.id : target,
        }
      : { provider: 'speech-to-speech', geminiLive: false, voiceModel: target }
    const saved = await writeIntelligenceSettings({ changes: patch, createIfMissing: true })
    console.log(`Configured voice provider=${saved.provider} model=${saved.voiceModel || target}`)
    return saved
  }
  const probe = await probeEnvironment()
  const settings = await readIntelligenceSettings()
  const installedOllama = probe.ollama?.models || []
  const payload = {
    current: { provider: settings.provider, model: settings.voiceModel },
    ollamaReachable: Boolean(probe.ollama?.reachable),
    installedOllama,
    recommendedLocalS2S: LOCAL_S2S_MODELS,
    cloudVoice: CLOUD_VOICE_MODELS,
  }
  if (json) {
    console.log(JSON.stringify(payload, null, 2))
    return payload
  }
  console.log(`Active: ${settings.provider} / ${settings.voiceModel || '(default)'}\n`)
  console.log(`Ollama (${payload.ollamaReachable ? 'online' : 'offline'}): ${installedOllama.join(', ') || 'none installed'}`)
  console.log('Local S2S presets:', LOCAL_S2S_MODELS.map(m => m.id).join(', '))
  console.log('Cloud voice presets:', CLOUD_VOICE_MODELS.map(m => m.id).join(', '))
  return payload
}

export async function runSetupWizard({ flags = {} } = {}) {
  const current = await readIntelligenceSettings()
  const interactive = !flags['non-interactive'] && stdin.isTTY && stdout.isTTY && !flags.provider && !flags['voice-model']
  let patch = {}

  if (interactive) {
    const rl = createInterface({ input: stdin, output: stdout })
    try {
      const modeAns = (await rl.question(`Voice mode [1=local S2S (${LOCAL_S2S_MODELS[0].id}), 2=Gemini Live] (current: ${current.provider}): `)).trim()
      if (modeAns === '2' || modeAns.toLowerCase().startsWith('g')) {
        const key = (await rl.question('Gemini API key (leave empty to keep existing): ')).trim()
        patch = {
          geminiLive: true,
          provider: 'google',
          voiceModel: 'gemini-3.8-live',
          ...(key ? { apiKey: key } : {}),
        }
      } else {
        const modelAns = (await rl.question(`Local Ollama model [${current.voiceModel || 'gemma4:e2b'}]: `)).trim()
        patch = { geminiLive: false, provider: 'speech-to-speech', voiceModel: modelAns || current.voiceModel || 'gemma4:e2b' }
      }
      const agentAns = (await rl.question(`Backend agent (opencode|codex|claude|llm|none) [${current.agent}]: `)).trim()
      if (agentAns) patch.agent = agentAns
      const permAns = (await rl.question(`Permission mode (ask|ask-higher-risk|yolo) [${current.permissionMode}]: `)).trim()
      if (permAns) patch.permissionMode = permAns
    } finally {
      rl.close()
    }
  } else {
    const provider = flags.provider ? String(flags.provider).toLowerCase() : ''
    if (provider === 'google' || provider === 'gemini-live' || provider === 'google-live') {
      patch.geminiLive = true
      patch.provider = 'google'
    } else if (provider === 'speech-to-speech' || provider === 'local') {
      patch.geminiLive = false
      patch.provider = 'speech-to-speech'
      if (!flags['voice-model'] && (!current.voiceModel || current.voiceModel.startsWith('gemini'))) {
        patch.voiceModel = 'gemma4:e2b'
      }
    } else if (provider) {
      patch.provider = provider
    }
    if (flags['voice-model']) patch.voiceModel = String(flags['voice-model'])
    if (flags.agent) patch.agent = String(flags.agent)
    if (flags.mode) patch.permissionMode = String(flags.mode)
    if (flags.tools !== undefined) patch.toolsEnabled = flags.tools !== 'false' && flags.tools !== 'none'
    if (flags.hud !== undefined) patch.voiceHud = flags.hud === true || flags.hud === '1' || flags.hud === 'true'
    if (flags['api-key']) patch.apiKey = String(flags['api-key'])
  }

  const saved = await writeIntelligenceSettings({ changes: patch, createIfMissing: true })
  if (flags.pull && saved.provider === 'speech-to-speech' && saved.voiceModel) {
    await runModels({ action: 'pull', target: saved.voiceModel })
  }
  console.log(`Saved settings: provider=${saved.provider} model=${saved.voiceModel || 'default'} agent=${saved.agent} mode=${saved.permissionMode}`)
  return saved
}
