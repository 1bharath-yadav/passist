import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const panelPath = new URL('../../omarchy-ui/AssistantPanel.qml', import.meta.url)
const promptPath = new URL('../../omarchy-ui/components/PromptBox.qml', import.meta.url)

test('assistant panel keeps page transitions mounted and animated', async () => {
  const source = await readFile(panelPath, 'utf8')

  assert.match(source, /clip:\s*true\s*\n\s*layer\.enabled:\s*true/)
  assert.match(source, /Behavior on opacity/) 
  assert.match(source, /Behavior on headerHeight/)
  assert.match(source, /Behavior on composerHeight/)
  assert.match(source, /Behavior on panelSpacing/)
  assert.match(source, /visible: opacity > 0\.01/)
})

test('assistant panel exposes the expected chat shortcuts in both focus contexts', async () => {
  const panel = await readFile(panelPath, 'utf8')
  const prompt = await readFile(promptPath, 'utf8')
  const source = `${panel}\n${prompt}`

  for (const action of ['newSession', 'toggleHistory', 'toggleSettings', 'focusComposer', 'cycleView']) {
    assert.match(source, new RegExp(action))
  }
  assert.match(source, /Key_PageUp/)
  assert.match(source, /Key_PageDown/)
  assert.match(source, /shortcutRequested/) 
})
