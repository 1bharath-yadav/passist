// Live feed: makes backend (any QAA backend) tool activity visible to the voice model.
// OFF by default: tool activity reaches the chat panel through task.progress events;
// speaking every tool step made the model talk continuously. Enable with PASSIST_SPEAK_PROGRESS=1.
//
// QAA publishes tool activity to UI clients only; its progress announcer is fed
// from agent *messages*. This factory subscribes to the TaskManager and offers
// a short description of the latest tool activity to that same announcer, so
// timing, coalescing, interruption and "never talk over the user" rules are
// QAA's own. Best-effort: any failure here must never affect the Task.

const PROGRESS_EVENT = 'task.progress'
const debug = process.env.PASSIST_FEED_DEBUG === '1'
  ? (...a) => console.error('[live-feed]', ...a) : () => {}
const MAX_TEXT = 80
const SECRET = /(sk-[\w-]{8,}|AIza[\w-]{20,}|Bearer\s+\S+|(?:key|token|secret|password)\s*[=:]\s*\S+)/gi

const clean = value => String(value ?? '').replace(SECRET, '[redacted]').replace(/\s+/g, ' ').trim()
const bound = value => clean(value).slice(0, MAX_TEXT)

/** Returns a short spoken-style description of an activity item, or null to skip it. */
export function describeActivity(activity) {
  if (!activity) return null
  if (activity.kind === 'tool') {
    const what = bound(activity.label || activity.detail || activity.tool)
    if (!what) return null
    if (activity.status === 'completed') return `finished: ${what}`
    if (activity.status === 'failed') return `failed: ${what}`
    return `working on: ${what}`
  }
  if (activity.kind === 'plan' && activity.detail) {
    return `plan step ${Number(activity.completed) + 1} of ${activity.total}: ${bound(activity.detail)}`
  }
  return null
}

/**
 * @param {object} deps
 * @param {() => object} deps.getTaskManager lazily resolved (the app builds it)
 * @param {(options: object) => object} deps.createDefault QAA's createTaskAnnouncementRuntime
 * @param {number} [deps.intervalMs] min gap between spoken updates
 * @param {boolean} [deps.speak] offer tool activity to the spoken announcer (default false)
 */
export function createLiveFeed({ getTaskManager, createDefault, intervalMs = 5000, speak = false }) {
  return function taskAnnouncementFactory(options) {
    if (!speak) return createDefault(options)
    const base = options.progressOptions || {}
    const runtime = createDefault({
      ...options,
      progressOptions: {
        ...base,
        intervalMs,
        deliveryRuntime: base.deliveryRuntime && {
          deliver: delivery => {
            debug('deliver', String(delivery.text).replace(/\n/g, ' | '))
            return base.deliveryRuntime.deliver(delivery)
          },
        },
        isDeliveryBlocked: () => {
          const blocked = base.isDeliveryBlocked?.() === true
          if (blocked) debug('delivery blocked')
          return blocked
        },
      },
    })
    const lastSeen = new Map()
    let unsubscribe = null
    try {
      unsubscribe = getTaskManager().subscribe(event => {
        if (event.type !== PROGRESS_EVENT) return
        const { task } = event
        debug('event', event.type, task?.id, JSON.stringify(task?.activity?.at(-1)))
        const activity = task?.activity?.findLast(item => describeActivity(item))
        const message = describeActivity(activity)
        if (!message) return
        const key = `${activity.id}:${message}`
        if (lastSeen.get(task.id) === key) return
        lastSeen.set(task.id, key)
        debug('offer', message)
        runtime.progress.offer({ taskId: task.id, startedAt: task.startedAt, message })
      })
    } catch (error) {
      options.progressOptions?.onError?.(error)
    }
    const { progress } = runtime
    return {
      ...runtime,
      progress: {
        offer: args => progress.offer(args),
        remove: id => { lastSeen.delete(id); progress.remove(id) },
        clear: () => { lastSeen.clear(); progress.clear() },
        flush: () => progress.flush(),
        close: () => { unsubscribe?.(); progress.close() },
      },
    }
  }
}
