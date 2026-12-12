import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readActiveSession } from '../active-session.mjs'

test('readActiveSession falls back to voice-default for a missing or unsafe file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'passist-active-'))
  try {
    assert.equal(await readActiveSession(join(dir, 'nope.json')), 'voice-default')
    await writeFile(join(dir, 'a.json'), '{"session_id":"passist-x-1"}')
    assert.equal(await readActiveSession(join(dir, 'a.json')), 'passist-x-1')
    await writeFile(join(dir, 'b.json'), '{"session_id":"../../evil"}')
    assert.equal(await readActiveSession(join(dir, 'b.json')), 'voice-default')
    await writeFile(join(dir, 'c.json'), 'not json')
    assert.equal(await readActiveSession(join(dir, 'c.json')), 'voice-default')
  } finally { await rm(dir, { recursive: true, force: true }) }
})
