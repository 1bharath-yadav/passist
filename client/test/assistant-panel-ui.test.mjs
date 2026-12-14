import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const uiDir = join(import.meta.dirname, '..', '..', 'omarchy-ui')
const readUi = rel => readFile(join(uiDir, rel), 'utf8')

test('BarWidget is minimal icon-only, lazy-loads AssistantPanel, and exposes PTT + HUD controls', async () => {
  const bar = await readUi('BarWidget.qml')
  assert.match(bar, /Style\.bar\.iconSlot/)
  assert.doesNotMatch(bar, /tickerText|tickerLabel|tickerViewport|#cbd3e4/i)
  assert.doesNotMatch(bar, /Component\.onCompleted:\s*ensurePanel\s*\(/)
  assert.match(bar, /VoiceHud\s*\{/)
  assert.match(bar, /function ptt\(action:\s*string\):\s*string/)
  assert.match(bar, /function toggleVoice\(\):\s*string/)
  assert.match(bar, /function voiceState\(\):\s*string/)
  assert.match(bar, /passist-root\.txt/)
})

test('AssistantPanel preserves shortcuts, slash palette, permission banner, and drops telemetry/glint bloat', async () => {
  const panel = await readUi('AssistantPanel.qml')
  const header = await readUi('components/PanelHeader.qml')
  const toolCard = await readUi('components/ToolCallCard.qml')
  const promptBox = await readUi('components/PromptBox.qml')
  const convo = await readUi('components/ConversationView.qml')

  assert.match(panel, /Shortcut\s*\{\s*sequences:\s*\["Ctrl\+O"\];\s*onActivated:\s*root\.cycleLayout\(\)\s*\}/)
  assert.match(panel, /Shortcut\s*\{\s*sequences:\s*\["Ctrl\+L"\];\s*onActivated:\s*root\.focusComposer\(\)\s*\}/)
  assert.match(panel, /Shortcut\s*\{\s*sequences:\s*\["Escape"\];\s*onActivated:\s*root\.handleEscape\(\)\s*\}/)
  assert.match(panel, /SlashPalette\s*\{/)
  assert.match(panel, /PermissionBanner\s*\{/)
  assert.doesNotMatch(panel, /interval:\s*5000|glint|telemetry/i)

  assert.doesNotMatch(header, /glintClear|ActionButton[^}]*glint/is)
  assert.doesNotMatch(convo, /lastRoute\s*\(turns\)|totalTokens|telemetryBar/i)
  assert.doesNotMatch(toolCard, /statusDot|tierBadge|tierPill|SequentialAnimation/i)

  assert.match(promptBox, /Ask Passist or type \/ for commands\.\.\./)
  assert.doesNotMatch(promptBox, /Dropdown|ButtonGroup|ToggleSwitch|OptionCard/i)
})

test('SettingsView uses qs.Ui Intelligence controls and Apply & Restart; VoiceHud is lock-safe and click-through', async () => {
  const settings = await readUi('components/SettingsView.qml')
  const hud = await readUi('components/VoiceHud.qml')
  const syncScript = await readUi('sync.sh')

  assert.match(settings, /Ui\.ToggleSwitch/)
  assert.match(settings, /Ui\.SearchableDropdown/)
  assert.match(settings, /Ui\.Dropdown/)
  assert.match(settings, /Ui\.ButtonGroup/)
  assert.match(settings, /text:\s*root\.applying \? "Applying\.\.\." : "Apply & Restart"/)

  assert.match(hud, /Ui\.OverlayWindow/)
  assert.match(hud, /shownKeyboardFocus:\s*WlrKeyboardFocus\.None/)
  assert.match(hud, /mask:\s*Region\s*\{\s*\}/)
  assert.match(hud, /!hostWidget\.barSessionLocked/)

  assert.doesNotMatch(syncScript, /live-transcript\.json|\bsed\b/)
})
