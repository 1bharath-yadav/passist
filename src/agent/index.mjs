// Agent layer: which backend agent / realtime provider runs, and how its work is surfaced.
export { cleanStaleGatewayLease, defaultStateDirectory, isGatewayProcess } from './gateway-lease.mjs'
export {
  defaultConfigPath,
  readIntelligenceSettings,
  readSettings,
  SETTING_KEYS,
  writeIntelligenceSettings,
  writeSettings,
} from './gateway-settings.mjs'
export { createLiveFeed, describeActivity } from './live-feed.mjs'
export { createCloseReasonGuard, createRealtimeCircuitBreaker } from './close-reason.mjs'
export { classifyErrorCode, normalizeErrorMessage } from './error-normalizer.mjs'
export { createSessionScopedBackend, isLoopbackUrl, scopedOwnerId } from './backend-wrapper.mjs'
export {
  ALWAYS_FULL_PERMISSION_AGENTS,
  buildVoiceModelOptions,
  CLOUD_VOICE_MODELS,
  LOCAL_S2S_MODELS,
  PERMISSION_MODES,
  PROVIDER_META,
} from './provider-catalog.mjs'
export { normalizePermissionMode } from '../tools/index.mjs'
export { findExecutable, probeEnvironment, probeTcp } from './probe.mjs'
