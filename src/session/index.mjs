// Session layer: durable sessions/turns and the event -> turn projection.
// Public interface; other layers import only from here.
export { appendTurn, DEFAULT_STATE_DIR, getHistory, isValidSessionId, listSessions, newSessionId } from './session-store.mjs'
export { createTurnAggregator } from './turn-aggregator.mjs'
export { importLegacyHistory } from './legacy-import.mjs'
export { DEFAULT_SESSION_ID, readActiveSession, writeActiveSession } from './active-session.mjs'
