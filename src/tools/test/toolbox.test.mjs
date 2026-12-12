import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GatewayClientToolsSchema } from '../../../vendor/qwen-audio-agent/shared/protocol/gateway-client-protocol.mjs'
import { createToolbox } from '../toolbox.mjs'

const env = extra => ({ PATH: process.env.PATH, ...extra })

test('definitions satisfy the gateway client-tool schema', () => {
  const { definitions } = createToolbox({ env: env() })
  assert.deepEqual(definitions.map(d => d.name), ['read_file', 'write_file', 'shell', 'screenshot'])
  assert.doesNotThrow(() => GatewayClientToolsSchema.parse(definitions))
})

test('definitions use only schema keywords every provider accepts', () => {
  const walk = schema => {
    for (const key of Object.keys(schema)) assert.ok(['type', 'properties', 'required', 'description', 'enum'].includes(key), `unexpected keyword ${key}`)
    for (const property of Object.values(schema.properties ?? {})) walk(property)
  }
  for (const definition of createToolbox({ env: env() }).definitions) walk(definition.inputSchema)
})

test('tool names do not shadow gateway tools (upstream drift guard)', () => {
  const dir = join(import.meta.dirname, '../../../vendor/qwen-audio-agent/server/src/frontend/tools/features')
  const reserved = new Set()
  for (const file of readdirSync(dir)) {
    for (const match of readFileSync(join(dir, file), 'utf8').matchAll(/_TOOL_NAME = '([a-z0-9_]+)'/g)) reserved.add(match[1])
  }
  assert.ok(reserved.size > 0, 'found no upstream tool names; the scan pattern needs updating')
  for (const { name } of createToolbox({ env: env() }).definitions) assert.ok(!reserved.has(name), `${name} collides with an upstream tool`)
})

test('PASSIST_TOOLS selects tools; none disables them all', () => {
  assert.deepEqual(createToolbox({ env: env({ PASSIST_TOOLS: 'read_file, shell' }) }).definitions.map(d => d.name), ['read_file', 'shell'])
  assert.deepEqual(createToolbox({ env: env({ PASSIST_TOOLS: 'none' }) }).definitions, [])
})

test('handle ignores actions it does not own and rejects non-object arguments safely', async () => {
  const box = createToolbox({ env: env() })
  assert.equal(await box.handle({ name: 'client.actions.desktop.presence.enter_sleep' }), undefined)
  assert.equal(await box.handle({ name: 'client.tool.unknown' }), undefined)
  const failed = await box.handle({ name: 'client.tool.shell', arguments: ['ls'] })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error.code, 'invalid_arguments')
})

test('the shell tool tells the model to keep going and where the Glint guide is', async () => {
  const { createShellTool } = await import('../shell.mjs')
  const { description } = createShellTool({ guide: '/cfg/glint-guide.md' }).definition
  assert.match(description, /cat \/cfg\/glint-guide\.md/)
  assert.match(description, /as many times in a row/)
  assert.match(description, /glint-cli/)
  assert.doesNotMatch(description, /Hand long or multi-step work/)
})
