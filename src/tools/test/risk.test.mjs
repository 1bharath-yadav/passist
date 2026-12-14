import test from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyBackendPermissionRisk,
  classifyClientToolRisk,
  createToolbox,
  shouldConfirmBackendPermission,
  shouldConfirmClientTool,
  summarizeToolAction,
} from '../index.mjs'

test('classifies client tool and backend permission risks accurately', () => {
  assert.equal(classifyClientToolRisk('read_file', { path: '/tmp/a' }), 'low')
  assert.equal(classifyClientToolRisk('screenshot', {}), 'low')
  assert.equal(classifyClientToolRisk('write_file', { path: '/tmp/a', content: 'x' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'ls -la' }), 'low')
  assert.equal(classifyClientToolRisk('shell', { command: 'rm -rf /tmp/foo' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'find . -maxdepth 2 -name "*.mjs"' }), 'low')
  assert.equal(classifyClientToolRisk('shell', { command: 'find /tmp -delete' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'find . -exec rm -rf {} +' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'fd -x rm' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'env' }), 'low')
  assert.equal(classifyClientToolRisk('shell', { command: 'env rm -rf /tmp/x' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'hyprctl -j clients' }), 'low')
  assert.equal(classifyClientToolRisk('shell', { command: 'hyprctl dispatch exec kitty' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'systemctl --user is-active passist.service' }), 'low')
  assert.equal(classifyClientToolRisk('shell', { command: 'systemctl --user stop status' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'git branch' }), 'low')
  assert.equal(classifyClientToolRisk('shell', { command: 'git branch --show-current' }), 'low')
  assert.equal(classifyClientToolRisk('shell', { command: 'git branch -D feat' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'git branch new-feat' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'git branch -aD feat' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'git branch -u origin/main' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'git diff --output=/tmp/x' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'git show --ext-diff HEAD' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'rg -n pattern src/' }), 'low')
  assert.equal(classifyClientToolRisk('shell', { command: 'rg --pre sh foo' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'rg --pre-glob=*.sh foo' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'ip -j -br addr' }), 'low')
  assert.equal(classifyClientToolRisk('shell', { command: 'ip route get 1.1.1.1' }), 'low')
  assert.equal(classifyClientToolRisk('shell', { command: 'ip link set eth0 down' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'ip route del default' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'ip -b /tmp/cmds' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'fd -Hx rm' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'systemctl -H remote status foo' }), 'high')
  assert.equal(classifyClientToolRisk('shell', { command: 'systemctl --machine=box is-active foo' }), 'high')

  assert.equal(classifyBackendPermissionRisk({ operation: { kind: 'read' } }), 'low')
  assert.equal(classifyBackendPermissionRisk({ operation: { kind: 'search' } }), 'low')
  assert.equal(classifyBackendPermissionRisk({ operation: { kind: 'execute' } }), 'high')
  assert.equal(classifyBackendPermissionRisk({ operation: { kind: 'edit' } }), 'high')
  assert.equal(classifyBackendPermissionRisk({}), 'high')
})

test('permission mode controls confirmation gating consistently', () => {
  assert.equal(shouldConfirmClientTool({ name: 'read_file', args: {}, mode: 'ask' }), true)
  assert.equal(shouldConfirmClientTool({ name: 'read_file', args: {}, mode: 'ask-higher-risk' }), false)
  assert.equal(shouldConfirmClientTool({ name: 'shell', args: { command: 'rm -f a' }, mode: 'ask-higher-risk' }), true)
  assert.equal(shouldConfirmClientTool({ name: 'shell', args: { command: 'rm -f a' }, mode: 'yolo' }), false)

  assert.equal(shouldConfirmBackendPermission({ permission: { operation: { kind: 'read' } }, mode: 'ask' }), true)
  assert.equal(shouldConfirmBackendPermission({ permission: { operation: { kind: 'read' } }, mode: 'ask-higher-risk' }), false)
  assert.equal(shouldConfirmBackendPermission({ permission: { operation: { kind: 'edit' } }, mode: 'ask-higher-risk' }), true)
  assert.equal(shouldConfirmBackendPermission({ permission: { operation: { kind: 'execute' } }, mode: 'yolo' }), false)

  assert.match(summarizeToolAction('shell', { command: 'echo hello' }), /echo hello/)
})

test('createToolbox invokes interactive confirm hook and caches always allowance per session', async () => {
  let promptCount = 0
  const box = createToolbox({
    permissionMode: 'ask-higher-risk',
    confirm: async () => {
      promptCount += 1
      return promptCount === 1 ? 'reject' : 'always'
    },
  })

  // Safe command bypasses confirm in ask-higher-risk mode
  const safeRes = await box.handle({ name: 'client.tool.shell', arguments: { command: 'echo safe' } })
  assert.equal(safeRes.status, 'completed')
  assert.equal(promptCount, 0)

  // High-risk command (shell metacharacters) prompts user
  const denied = await box.handle({ name: 'client.tool.shell', arguments: { command: 'echo a && echo b' } })
  assert.equal(denied.status, 'failed')
  assert.match(denied.error.message, /denied/i)
  assert.equal(promptCount, 1)

  const allowedOnce = await box.handle({ name: 'client.tool.shell', arguments: { command: 'echo a && echo b' } })
  assert.equal(allowedOnce.status, 'completed')
  assert.equal(promptCount, 2)

  // Session-remembered by 'always': should not prompt again
  const allowedCached = await box.handle({ name: 'client.tool.shell', arguments: { command: 'echo c && echo d' } })
  assert.equal(allowedCached.status, 'completed')
  assert.equal(promptCount, 2)
})

test('createToolbox enforces enabledTools and refreshes definitions via setEnabledTools', async () => {
  const box = createToolbox({ enabledTools: 'none' })
  assert.deepEqual(box.definitions, [])
  assert.equal(await box.handle({ name: 'client.tool.read_file', arguments: { path: '/etc/hosts' } }), undefined)

  box.setEnabledTools('read_file,screenshot')
  assert.deepEqual(box.definitions.map(d => d.name), ['read_file', 'screenshot'])

  box.setEnabledTools('')
  assert.equal(box.definitions.length, 4)
})
