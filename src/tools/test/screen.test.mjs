import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createScreenTool } from '../screen.mjs'

const ok = stdout => ({ code: 0, stdout: Buffer.from(stdout), stderr: Buffer.alloc(0), truncated: false })

async function withTool(handlers, fn, { sent = [] } = {}) {
  const outDir = await mkdtemp(join(tmpdir(), 'passist-shots-'))
  const calls = []
  let clock = 0
  const run = async (file, args) => { calls.push([file, ...args]); return handlers[file](args, calls.length) }
  const tool = createScreenTool({ outDir, run, now: () => ++clock, sendImage: image => { sent.push(image); return true } })
  try { await fn({ tool, calls, outDir, sent }) } finally { await rm(outDir, { recursive: true, force: true }) }
}

test('captures the whole screen, saves a private copy and attaches it for the model', async () => {
  await withTool({ grim: () => ok('JPEGDATA') }, async ({ tool, calls, outDir, sent }) => {
    const out = await tool.run({}, { env: {} })
    assert.deepEqual(calls[0], ['grim', '-t', 'jpeg', '-q', '70', '-s', '0.6', '-'])
    assert.equal(out.attached, true)
    assert.deepEqual(sent, [Buffer.from('JPEGDATA').toString('base64')])
    assert.equal((await stat(out.saved)).mode & 0o777, 0o600)
    assert.equal((await readdir(outDir)).length, 1)
  })
})

test('window target uses the focused window geometry; region uses slurp', async () => {
  const hypr = () => ok(JSON.stringify({ at: [10, 20], size: [800, 600] }))
  await withTool({ grim: () => ok('x'), hyprctl: hypr }, async ({ tool, calls }) => {
    await tool.run({ target: 'window' }, { env: {} })
    assert.deepEqual(calls.at(-1).slice(-3), ['-g', '10,20 800x600', '-'])
  })
  await withTool({ grim: () => ok('x'), slurp: () => ok('5,6 100x50\n') }, async ({ tool, calls }) => {
    await tool.run({ target: 'region' }, { env: {} })
    assert.deepEqual(calls.at(-1).slice(-3), ['-g', '5,6 100x50', '-'])
  })
})

test('a cancelled selection, no window and grim failure are reported', async () => {
  await withTool({ slurp: () => ({ code: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }) }, async ({ tool }) => {
    await assert.rejects(tool.run({ target: 'region' }, { env: {} }), { code: 'selection_cancelled' })
  })
  await withTool({ hyprctl: () => ok('{}') }, async ({ tool }) => {
    await assert.rejects(tool.run({ target: 'window' }, { env: {} }), { code: 'no_active_window' })
  })
  await withTool({ grim: () => ({ code: 1, stdout: Buffer.alloc(0), stderr: Buffer.from('no display') }) }, async ({ tool }) => {
    await assert.rejects(tool.run({}, { env: {} }), { code: 'capture_failed' })
  })
})

test('oversized captures are retried at a smaller scale', async () => {
  const big = Buffer.alloc(200 * 1024)
  await withTool({ grim: (args, n) => ok(n === 1 ? big : 'small') }, async ({ tool, calls }) => {
    const out = await tool.run({}, { env: {} })
    assert.equal(calls.length, 2)
    assert.equal(calls[1][6], '0.45')
    assert.equal(out.bytes, 5)
  })
})

test('only the newest ten screenshots are kept', async () => {
  await withTool({ grim: () => ok('x') }, async ({ tool, outDir }) => {
    for (let i = 0; i < 12; i++) await tool.run({}, { env: {} })
    assert.equal((await readdir(outDir)).length, 10)
  })
})
