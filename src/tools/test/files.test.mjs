import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createToolbox } from '../toolbox.mjs'

async function withBox(fn) {
  const home = await mkdtemp(join(tmpdir(), 'passist-files-'))
  const box = createToolbox({ home, env: { PATH: process.env.PATH }, outDir: join(home, 'shots') })
  const call = (name, args) => box.handle({ name: `client.tool.${name}`, arguments: args })
  try { await fn({ home, call }) } finally { await rm(home, { recursive: true, force: true }) }
}

test('write_file creates, refuses silent overwrite, then overwrites and appends on request', async () => {
  await withBox(async ({ home, call }) => {
    const made = await call('write_file', { path: '~/a/note.txt', content: 'one' })
    assert.deepEqual(made.output, { path: join(home, 'a/note.txt'), bytes: 3, created: true })
    assert.equal((await call('write_file', { path: '~/a/note.txt', content: 'two' })).error.code, 'exists')
    await call('write_file', { path: '~/a/note.txt', content: 'two', overwrite: true })
    await call('write_file', { path: '~/a/note.txt', content: '+3', append: true })
    assert.equal(await readFile(join(home, 'a/note.txt'), 'utf8'), 'two+3')
    assert.deepEqual(await readdir(join(home, 'a')), ['note.txt'], 'no temp file left behind')
  })
})

test('read_file pages through a file and reports truncation', async () => {
  await withBox(async ({ home, call }) => {
    await writeFile(join(home, 'big.txt'), 'abcdefghij')
    const first = (await call('read_file', { path: '~/big.txt', length: 4 })).output
    assert.deepEqual([first.content, first.truncated, first.size], ['abcd', true, 10])
    const rest = (await call('read_file', { path: '~/big.txt', offset: 4, length: 100 })).output
    assert.deepEqual([rest.content, rest.truncated], ['efghij', false])
  })
})

test('read_file refuses binaries, directories, missing files and secrets', async () => {
  await withBox(async ({ home, call }) => {
    await writeFile(join(home, 'bin.dat'), Buffer.from([65, 0, 66]))
    await writeFile(join(home, '.env'), 'KEY=1')
    const code = async args => (await call('read_file', args)).error?.code
    assert.equal(await code({ path: '~/bin.dat' }), 'binary_file')
    assert.equal(await code({ path: '~' }), 'is_directory')
    assert.equal(await code({ path: '~/nope' }), 'not_found')
    assert.equal(await code({ path: '~/.env' }), 'path_denied')
    assert.equal(await code({ path: '~/bin.dat', length: 0 }), 'invalid_arguments')
  })
})

test('write_file enforces size and location limits', async () => {
  await withBox(async ({ call }) => {
    assert.equal((await call('write_file', { path: '~/big', content: 'x'.repeat(256 * 1024 + 1) })).error.code, 'too_large')
    assert.equal((await call('write_file', { path: '/etc/x', content: 'x' })).error.code, 'path_denied')
    assert.equal((await call('write_file', { path: '~/x' })).error.code, 'invalid_arguments')
  })
})
