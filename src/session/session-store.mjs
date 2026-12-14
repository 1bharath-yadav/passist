// Local session/history store.
//
// The old Rust runtime served /v1/sessions and /v1/history itself. QAA's
// gateway has no equivalent — its own docs say frontend conversation history
// stays at the frontend — so AssistantPanel's "Sessions" sidebar needs
// somewhere to persist to. This is that somewhere: one JSON file per session
// under stateDir, plus a small index for the sidebar list. Pure I/O module,
// no gateway or QML knowledge; client/ui-adapter.mjs is the only caller.
// Files are private (0600) like the rest of ~/.local/state/passist.

import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const DEFAULT_STATE_DIR = join(homedir(), '.local', 'state', 'passist', 'sessions')
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
const TITLE_LENGTH = 60
const PREVIEW_LENGTH = 140

export function isValidSessionId(id) {
  return ID_PATTERN.test(String(id ?? ''))
}

/** A fresh id in the same shape the panel mints (also a valid Gateway sessionId). */
export function newSessionId(now = Date.now, random = Math.random) {
  return `passist-${now().toString(36)}-${random().toString(36).slice(2, 7)}`
}

function sessionFile(stateDir, id) {
  return join(stateDir, `${id}.json`)
}

function indexFile(stateDir) {
  return join(stateDir, 'index.json')
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return fallback
    throw error
  }
}

/** Write-tmp-then-rename: readers never see a partial file. */
async function writeJsonAtomic(path, value) {
  const tmp = `${path}.tmp-${randomUUID()}`
  await writeFile(tmp, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 }) // conversations are private
  try {
    await rename(tmp, path)
  } catch (error) {
    await unlink(tmp).catch(() => {})
    throw error
  }
}

function summarize(turns) {
  const first = turns.find(turn => turn.user)
  const last = turns.at(-1)
  const title = String(first?.user || '').replace(/\s+/g, ' ').trim().slice(0, TITLE_LENGTH)
  const preview = String(last?.assistant || last?.user || '').replace(/\s+/g, ' ').trim().slice(0, PREVIEW_LENGTH)
  return { title, preview }
}

/** @returns {Promise<{items: object[]}>} sessions newest-first, for the sidebar list. */
export async function listSessions({ limit = 40, query = '', stateDir = DEFAULT_STATE_DIR } = {}) {
  const index = await readJson(indexFile(stateDir), [])
  const needle = String(query || '').trim().toLowerCase()
  const filtered = needle
    ? index.filter(item =>
        String(item.title || '').toLowerCase().includes(needle)
        || String(item.preview || '').toLowerCase().includes(needle)
        || String(item.session_id || '').toLowerCase().includes(needle))
    : index
  const items = filtered
    .slice()
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
    .slice(0, Math.max(0, limit))
  return { items }
}

/** @returns {Promise<{session_id: string, items: object[]}>} a session's turns, oldest-first. */
export async function getHistory({ sessionId, limit = 30, stateDir = DEFAULT_STATE_DIR } = {}) {
  if (!isValidSessionId(sessionId)) return { session_id: String(sessionId ?? ''), items: [] }
  const turns = await readJson(sessionFile(stateDir, sessionId), [])
  const items = limit > 0 ? turns.slice(-limit) : turns.slice()
  return { session_id: sessionId, items }
}

/**
 * Appends one completed turn to a session and refreshes its index entry.
 * Not safe for concurrent callers on the same sessionId (single UI process
 * owns writes in practice); each call does its own read-modify-write.
 */
export async function appendTurn({ sessionId, turn, stateDir = DEFAULT_STATE_DIR } = {}) {
  if (!isValidSessionId(sessionId)) throw new Error(`invalid session id: ${JSON.stringify(sessionId)}`)
  if (!turn || typeof turn !== 'object') throw new Error('turn must be an object')
  await mkdir(stateDir, { recursive: true, mode: 0o700 })

  const turns = await readJson(sessionFile(stateDir, sessionId), [])
  turns.push({ timestamp: new Date().toISOString(), ...turn })
  await writeJsonAtomic(sessionFile(stateDir, sessionId), turns)

  const index = await readJson(indexFile(stateDir), [])
  const { title, preview } = summarize(turns)
  const entry = {
    session_id: sessionId,
    title: title || 'New conversation',
    preview,
    updated_at: turns.at(-1).timestamp,
    message_count: turns.length,
  }
  const next = index.filter(item => item.session_id !== sessionId)
  next.push(entry)
  await writeJsonAtomic(indexFile(stateDir), next)

  return entry
}
