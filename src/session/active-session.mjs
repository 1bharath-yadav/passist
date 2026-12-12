import { readFile } from 'node:fs/promises'
import { isValidSessionId } from './session-store.mjs'

export const DEFAULT_SESSION_ID = 'voice-default'

/** The panel persists its selected session here; the adapter only needs it at startup. */
export async function readActiveSession(path) {
  try {
    const id = JSON.parse(await readFile(path, 'utf8')).session_id
    return isValidSessionId(id) ? id : DEFAULT_SESSION_ID
  } catch {
    return DEFAULT_SESSION_ID
  }
}
