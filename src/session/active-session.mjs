import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { isValidSessionId } from './session-store.mjs'

export const DEFAULT_SESSION_ID = 'voice-default'

/** Reads the active session id persisted under ~/.local/state/passist/active-session.json. */
export async function readActiveSession(path) {
  try {
    const id = JSON.parse(await readFile(path, 'utf8')).session_id
    return isValidSessionId(id) ? id : DEFAULT_SESSION_ID
  } catch {
    return DEFAULT_SESSION_ID
  }
}

/** Atomically writes the active session id with private (0600) permissions. */
export async function writeActiveSession(path, sessionId, now = Date.now) {
  if (!isValidSessionId(sessionId)) throw new Error(`invalid session id: ${JSON.stringify(sessionId)}`)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.tmp-${randomUUID()}`
  const payload = JSON.stringify({
    session_id: sessionId,
    updated_at: new Date(now()).toISOString(),
  }) + '\n'
  await writeFile(tmp, payload, { encoding: 'utf8', mode: 0o600 })
  try {
    await rename(tmp, path)
  } catch (error) {
    await unlink(tmp).catch(() => {})
    throw error
  }
  return sessionId
}
