// Agent layer: which backend agent / realtime provider runs, and how its work is surfaced.
export { cleanStaleGatewayLease, defaultStateDirectory, isGatewayProcess } from './gateway-lease.mjs'
export { defaultConfigPath, readSettings, writeSettings } from './gateway-settings.mjs'
export { createLiveFeed, describeActivity } from './live-feed.mjs'
export { createCloseReasonGuard } from './close-reason.mjs'
