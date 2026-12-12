import test from 'node:test'
import assert from 'node:assert/strict'
import { createToolbox } from '../toolbox.mjs'

const box = createToolbox({ home: process.env.HOME, env: { PATH: process.env.PATH, HOME: process.env.HOME, GOOGLE_API_KEY: 'leak-me' }, outDir: '/tmp/passist-test-shots' })
const shell = args => box.handle({ name: 'client.tool.shell', arguments: args })

test('returns exit code, stdout and stderr', async () => {
  const done = await shell({ command: 'echo out; echo err >&2; exit 3' })
  assert.equal(done.status, 'completed')
  assert.equal(done.output.exit_code, 3)
  assert.equal(done.output.stdout, 'out\n')
  assert.equal(done.output.stderr, 'err\n')
})

test('credential variables are not visible to the command', async () => {
  const done = await shell({ command: 'echo "[$GOOGLE_API_KEY]"' })
  assert.equal(done.output.stdout, '[]\n')
})

test('a command past its deadline is killed with its children', async () => {
  const started = Date.now()
  const done = await shell({ command: 'sleep 30 & wait', timeout_s: 1 })
  assert.equal(done.output.timed_out, true)
  assert.ok(Date.now() - started < 5000)
})

test('long output keeps the tail and says so', async () => {
  const done = await shell({ command: 'seq 1 5000' })
  assert.equal(done.output.truncated, true)
  assert.ok(done.output.stdout.length <= 6000)
  assert.ok(done.output.stdout.trimEnd().endsWith('5000'))
})

test('denied commands, bad cwd and bad arguments fail with a code', async () => {
  assert.equal((await shell({ command: 'rm -rf /' })).error.code, 'command_denied')
  assert.equal((await shell({ command: 'pwd', cwd: '~/.ssh' })).error.code, 'path_denied')
  assert.equal((await shell({})).error.code, 'invalid_arguments')
  assert.equal((await shell({ command: 'true', timeout_s: 500 })).error.code, 'invalid_arguments')
})

test('runs in the requested directory', async () => {
  const done = await shell({ command: 'pwd', cwd: '/tmp' })
  assert.equal(done.output.stdout.trim(), '/tmp')
})
