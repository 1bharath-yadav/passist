import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, lstat, mkdtemp, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { linkCli } from '../cli-link.mjs'

async function withDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'passist-link-'))
  try { await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

async function tool(dir) {
  const source = join(dir, 'glint.js')
  await writeFile(source, '#!/usr/bin/env node\n')
  await chmod(source, 0o755)
  return source
}

test('links an executable CLI into the bin directory, once', async () => {
  await withDir(async dir => {
    const source = await tool(dir), binDir = join(dir, 'bin')
    assert.equal((await linkCli({ source, binDir, name: 'glint-cli' })).status, 'linked')
    assert.equal(await readlink(join(binDir, 'glint-cli')), source)
    assert.equal((await linkCli({ source, binDir, name: 'glint-cli' })).status, 'unchanged')
  })
})

test('a missing or non-executable source is reported, not linked', async () => {
  await withDir(async dir => {
    assert.equal((await linkCli({ source: join(dir, 'nope'), binDir: dir, name: 'x' })).status, 'missing')
    const plain = join(dir, 'plain')
    await writeFile(plain, 'x')
    assert.equal((await linkCli({ source: plain, binDir: dir, name: 'x' })).status, 'missing')
  })
})

test('an existing file or a link to something else is left alone', async () => {
  await withDir(async dir => {
    const source = await tool(dir)
    await writeFile(join(dir, 'taken'), 'mine')
    assert.equal((await linkCli({ source, binDir: dir, name: 'taken' })).status, 'exists')
    await symlink('/usr/bin/env', join(dir, 'other'))
    assert.equal((await linkCli({ source, binDir: dir, name: 'other' })).status, 'exists')
    assert.equal((await lstat(join(dir, 'taken'))).isFile(), true)
  })
})
