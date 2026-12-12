// The Gateway retries a rejected API key forever: on a socket close it drops the frontend before
// its connect-failure handler runs, so the error is never classified. It does log the close
// reason first. After an auth rejection, report the provider as unconfigured: the next attempt
// then fails as fatal and shows the reason. A new key needs a restart anyway (config is read once).
// The vendored Gateway stays unmodified.
const CLOSED = 'realtime.transport_closed'
const REJECTED = /api key|unauthenticated|permission[_ ]denied/i

export function createCloseReasonGuard() {
  let rejected = ''
  let provider = null

  /** Wraps a Gateway logger (and its children) so close reasons are seen. */
  const observe = logger => {
    const tap = level => (event, fields, message) => {
      if (event === CLOSED && provider && fields?.code !== 1000 && REJECTED.test(fields?.reason || '')) {
        rejected = String(fields.reason)
        provider.missingConfigurationMessage = `${rejected} Update the key, then restart Passist.`
      }
      logger[level](event, fields, message)
    }
    return Object.freeze({ ...logger, info: tap('info'), warn: tap('warn'), child: context => observe(logger.child(context)) })
  }

  const patch = target => {
    if (typeof target?.isConfigured !== 'function') return false
    const original = target.isConfigured
    provider = target
    target.isConfigured = () => !rejected && original.call(target)
    return true
  }

  return { observe, patch }
}
