import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installInstructions, memoryFiles, qwaudioDir } from '../index.mjs'

async function withDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'passist-memory-'))
  try { await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

test('qwaudioDir honours QWAUDIO_CONFIG_DIR, then XDG_CONFIG_HOME, then ~/.config', () => {
  assert.equal(qwaudioDir({ QWAUDIO_CONFIG_DIR: '/x/q' }, '/h'), '/x/q')
  assert.equal(qwaudioDir({ XDG_CONFIG_HOME: '/x/c' }, '/h'), '/x/c/qwaudio')
  assert.equal(qwaudioDir({}, '/h'), '/h/.config/qwaudio')
})

test('memoryFiles lists user overrides before the persona before memories', () => {
  const files = memoryFiles('/q')
  assert.deepEqual(Object.keys(files), ['user', 'assistant', 'memory'])
  assert.equal(files.assistant, '/q/ASSISTANT.md')
})

test('installInstructions installs, is idempotent, and backs up a different file', async () => {
  await withDir(async dir => {
    const source = join(dir, 'src.md'), target = join(dir, 'cfg', 'ASSISTANT.md')
    await writeFile(source, 'v1')
    assert.deepEqual(await installInstructions({ source, target }), { status: 'installed' })
    assert.equal((await stat(target)).mode & 0o777, 0o600)
    assert.deepEqual(await installInstructions({ source, target }), { status: 'unchanged' })

    await writeFile(target, 'local edit')
    await writeFile(source, 'v2')
    const out = await installInstructions({ source, target, now: () => 1 })
    assert.equal(out.status, 'installed')
    assert.equal(await readFile(out.backup, 'utf8'), 'local edit')
    assert.equal(await readFile(target, 'utf8'), 'v2')
  })
})

test('only the newest three timestamped backups are kept', async () => {
  await withDir(async dir => {
    const source = join(dir, 'src.md'), target = join(dir, 'ASSISTANT.md')
    await writeFile(target, 'start')
    for (let i = 1; i <= 6; i++) {
      await writeFile(source, `v${i}`)
      await installInstructions({ source, target, now: () => i })
    }
    const backups = (await readdir(dir)).filter(name => name.includes('.backup-')).sort()
    assert.deepEqual(backups, ['ASSISTANT.md.backup-4', 'ASSISTANT.md.backup-5', 'ASSISTANT.md.backup-6'])
  })
})
