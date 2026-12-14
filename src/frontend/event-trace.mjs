import { appendFile, rename, stat } from 'node:fs/promises'

const short = value => String(value ?? '').slice(0, 8)
const size = value => String(value ?? '').length
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024

/**
 * Opt-in trace of what reaches the panel: event types, ids and text lengths, never the text itself.
 * Bounded and rotated at `maxBytes` (default 2 MB -> `.1`) so trace logs never grow unbounded.
 */
export function createEventTrace(
  path,
  { now = Date.now, write = appendFile, statImpl = stat, renameImpl = rename, maxBytes = DEFAULT_MAX_BYTES } = {},
) {
  if (!path) return { enabled: false, gateway() {}, ui() {} }

  const canRotate = write === appendFile || statImpl !== stat
  let writesSinceCheck = 0
  let rotating = null

  const maybeRotate = () => {
    if (!canRotate || maxBytes <= 0 || rotating) return
    writesSinceCheck += 1
    if (writesSinceCheck < 50) return
    writesSinceCheck = 0
    rotating = Promise.resolve()
      .then(async () => {
        const info = await statImpl(path)
        if (info.size >= maxBytes) await renameImpl(path, `${path}.1`).catch(() => {})
      })
      .catch(() => {})
      .finally(() => { rotating = null })
  }

  const put = entry => {
    const line = `${JSON.stringify({ t: now(), ...entry })}\n`
    Promise.resolve(write(path, line)).catch(() => {})
    maybeRotate()
  }

  return {
    enabled: true,
    gateway(event) {
      if (!event || typeof event !== 'object' || event.type === 'audio.delta') return
      put({
        from: 'gateway',
        type: event.type,
        role: event.role,
        origin: event.origin,
        state: event.state,
        turn: short(event.turnId),
        len: size(event.content),
        task: short(event.task?.id),
        tool: event.name,
      })
    },
    ui(line) {
      if (line?.kind !== 'voice') return
      const event = line.event || {}
      put({
        from: 'ui',
        status: event.status,
        id: short(event.id),
        session: short(event.session_id),
        text: size(event.text),
        response: size(event.response),
        tools: event.tool_calls?.length ?? 0,
      })
    },
    flush: () => rotating || Promise.resolve(),
  }
}
