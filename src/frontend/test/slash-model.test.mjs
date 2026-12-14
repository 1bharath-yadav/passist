import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import vm from 'node:vm'

async function loadSlashModel() {
  const file = join(import.meta.dirname, '..', '..', '..', 'omarchy-ui', 'components', 'SlashModel.js')
  const raw = (await readFile(file, 'utf8')).replace(/^\s*\.pragma\s+library\s*/m, '')
  const ctx = vm.createContext({ Object, String, Array, Math })
  vm.runInContext(
    `${raw}\nthis.__exports = { scoreMatch, buildCommands, querySlash, buildOptionPatch, formatDoctorMarkdown };`,
    ctx,
  )
  return ctx.__exports
}

test('SlashModel ranks prefix/word/fuzzy matches and drills into two-stage dynamic options', async () => {
  const { querySlash, buildOptionPatch, formatDoctorMarkdown } = await loadSlashModel()
  const settings = {
    provider: 'speech-to-speech',
    voiceModel: 'gemma4:e2b',
    agent: 'opencode',
    permissionMode: 'ask-higher-risk',
    toolsEnabled: true,
    voiceHud: false,
    voiceModels: [
      { id: 'gemini-3.8-live', label: 'Gemini 3.8 Live (Cloud)', provider: 'google', description: 'Google Gemini Live' },
      { id: 'gemma4:e2b', label: 'Gemma 4 E2B (Local)', provider: 'speech-to-speech', description: 'Local S2S' },
    ],
    agents: [
      { id: 'opencode', label: 'OpenCode' },
      { id: 'none', label: 'Voice only' },
    ],
    permissionModes: [
      { id: 'ask', label: 'Ask', description: 'Confirm every tool' },
      { id: 'ask-higher-risk', label: 'Ask Higher Risk', description: 'Confirm writes & shell' },
      { id: 'yolo', label: 'Yolo', description: 'Auto-allow enabled tools' },
    ],
  }
  const probe = {
    gateway: { reachable: true },
    s2s: { reachable: true },
    ollama: { reachable: true, models: ['gemma4:e2b', 'qwen3:8b'] },
    audio: { pipewire: true, aecSupported: true },
    speech: { ptts: true, whisperServer: true },
    agents: { opencode: { installed: true } },
  }

  assert.equal(querySlash('plain prompt', '', settings, probe).active, false)

  const stage1 = querySlash('/vo', '', settings, probe)
  assert.equal(stage1.active, true)
  assert.equal(stage1.stage, 1)
  assert.equal(stage1.items[0].id, 'voice')

  const stage2 = querySlash('/model qwe', 'model', settings, probe)
  assert.equal(stage2.stage, 2)
  assert.equal(stage2.items[0].id, 'qwen3:8b')

  const patch = JSON.parse(JSON.stringify(buildOptionPatch('mode', { id: 'yolo' })))
  assert.deepEqual(patch, { apply: true, changes: { permissionMode: 'yolo' } })

  const doc = formatDoctorMarkdown(probe)
  assert.match(doc, /Gateway \(:3101\): online/)
  assert.match(doc, /WebRTC AEC/)
  assert.match(doc, /qwen3:8b/)
})
