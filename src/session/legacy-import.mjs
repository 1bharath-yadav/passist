// One-time import of the old Rust service's history (history.jsonl, one turn
// per line across all sessions) into the per-session store, so the panel's
// Sessions view keeps every past conversation after the move to QAA.
//
// Safe to run again: turns already present (same session, timestamp and user
// text) are skipped, so an interrupted import can simply be repeated.
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { appendTurn, DEFAULT_STATE_DIR, getHistory, isValidSessionId } from './session-store.mjs'

export const DEFAULT_LEGACY_HISTORY = join(homedir(), '.local', 'state', 'passist', 'history.jsonl')

/** @returns {Promise<{imported: number, duplicates: number, skipped: number, sessions: number, found: boolean}>} */
export async function importLegacyHistory({ legacyPath = DEFAULT_LEGACY_HISTORY, stateDir = DEFAULT_STATE_DIR } = {}) {
  const result = { imported: 0, duplicates: 0, skipped: 0, sessions: 0, found: true }
  let text
  try {
    text = await readFile(legacyPath, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return { ...result, found: false }
    throw error
  }

  const known = new Map() // sessionId -> Set of "timestamp\nuser" already stored
  const touched = new Set()
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let record
    try { record = JSON.parse(line) } catch { result.skipped++; continue }
    const sessionId = record?.session_id
    if (!isValidSessionId(sessionId) || typeof record.user !== 'string' || typeof record.assistant !== 'string' || !record.timestamp) {
      result.skipped++
      continue
    }
    if (!known.has(sessionId)) {
      const { items } = await getHistory({ sessionId, limit: 0, stateDir })
      known.set(sessionId, new Set(items.map(t => `${t.timestamp}\n${t.user}`)))
    }
    const seen = known.get(sessionId)
    const key = `${record.timestamp}\n${record.user}`
    if (seen.has(key)) { result.duplicates++; continue }
    await appendTurn({
      sessionId, stateDir,
      turn: {
        timestamp: record.timestamp,
        user: record.user,
        assistant: record.assistant,
        route: record.route ?? '',
        model: record.model ?? '',
        tool_calls: Array.isArray(record.tool_calls) ? record.tool_calls : [],
      },
    })
    seen.add(key)
    touched.add(sessionId)
    result.imported++
  }
  result.sessions = touched.size
  return result
}
