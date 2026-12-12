import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getHistory, listSessions } from '../session-store.mjs'
import { importLegacyHistory } from '../legacy-import.mjs'

const turn = (session_id, timestamp, user, extra = {}) =>
  JSON.stringify({ schema: 2, session_id, timestamp, user, assistant: `re: ${user}`, route: 'opencode', model: 'm', private_sensitive: false, ...extra })

async function withFiles(lines, run) {
  const dir = await mkdtemp(join(tmpdir(), 'passist-legacy-'))
  const legacyPath = join(dir, 'history.jsonl')
  await writeFile(legacyPath, lines.join('\n') + '\n')
  try { await run({ legacyPath, stateDir: join(dir, 'sessions') }) } finally { await rm(dir, { recursive: true, force: true }) }
}

test('imports turns per session in order, keeping timestamps and tool calls', async () => {
  const tools = [{ id: 't1', name: 'bash', status: 'completed' }]
  await withFiles([
    turn('a', '2026-10-29T01:00:00.000Z', 'first'),
    turn('b', '2026-10-30T01:00:00.000Z', 'other session'),
    turn('a', '2026-10-31T01:00:00.000Z', 'second', { tool_calls: tools }),
  ], async paths => {
    const result = await importLegacyHistory(paths)
    assert.deepEqual(result, { imported: 3, duplicates: 0, skipped: 0, sessions: 2, found: true })
    const a = await getHistory({ sessionId: 'a', stateDir: paths.stateDir })
    assert.deepEqual(a.items.map(t => t.user), ['first', 'second'])
    assert.equal(a.items[1].timestamp, '2026-10-31T01:00:00.000Z')
    assert.deepEqual(a.items[1].tool_calls, tools)
    const { items } = await listSessions({ stateDir: paths.stateDir })
    assert.deepEqual(items.map(s => s.session_id), ['a', 'b'], 'newest activity first')
  })
})

test('running the import twice adds nothing the second time', async () => {
  await withFiles([turn('a', '2026-10-29T01:00:00.000Z', 'x'), turn('a', '2026-10-29T02:00:00.000Z', 'y')], async paths => {
    await importLegacyHistory(paths)
    const again = await importLegacyHistory(paths)
    assert.equal(again.imported, 0)
    assert.equal(again.duplicates, 2)
    assert.equal((await getHistory({ sessionId: 'a', stateDir: paths.stateDir })).items.length, 2)
  })
})

test('unusable lines are counted and skipped, never fatal', async () => {
  await withFiles([
    'not json at all',
    turn('../escape', '2026-10-29T01:00:00.000Z', 'bad id'),
    JSON.stringify({ session_id: 'a', user: 'no timestamp', assistant: 'x' }),
    turn('a', '2026-10-29T01:00:00.000Z', 'good'),
  ], async paths => {
    const result = await importLegacyHistory(paths)
    assert.equal(result.imported, 1)
    assert.equal(result.skipped, 3)
  })
})

test('a missing legacy file is reported, not an error', async () => {
  const result = await importLegacyHistory({ legacyPath: '/nonexistent/history.jsonl', stateDir: '/nonexistent/sessions' })
  assert.equal(result.found, false)
  assert.equal(result.imported, 0)
})
