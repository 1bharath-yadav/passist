import { appendFile } from 'node:fs/promises'

const short = value => String(value ?? '').slice(0, 8)
const size = value => String(value ?? '').length

/**
 * Opt-in trace of what reaches the panel: event types, ids and text lengths, never the text itself.
 * Enabled with PASSIST_EVENT_TRACE=<file>, or by creating ~/.local/state/passist/trace-events.
 * Used to see where a live update stops (gateway -> aggregator -> panel).
 * @param {string} [path] where to append JSON lines; empty disables the trace
 */
export function createEventTrace(path, { now = Date.now, write = appendFile } = {}) {
  if (!path) return { enabled: false, gateway() {}, ui() {} }
  const put = entry => { Promise.resolve(write(path, `${JSON.stringify({ t: now(), ...entry })}\n`)).catch(() => {}) }
  return {
    enabled: true,
    /** A raw gateway event. Audio chunks are skipped: there are hundreds per answer. */
    gateway(event) {
      if (!event || typeof event !== 'object' || event.type === 'audio.delta') return
      put({
        from: 'gateway', type: event.type, role: event.role, origin: event.origin, state: event.state,
        turn: short(event.turnId), len: size(event.content), task: short(event.task?.id), tool: event.name,
      })
    },
    /** A line sent to the panel. */
    ui(line) {
      if (line?.kind !== 'voice') return
      const event = line.event || {}
      put({
        from: 'ui', status: event.status, id: short(event.id), session: short(event.session_id),
        text: size(event.text), response: size(event.response), tools: event.tool_calls?.length ?? 0,
      })
    },
  }
}
