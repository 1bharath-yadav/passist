// Replaces QAA's default bootstrap: identical, plus the live tool-activity feed.
import { createGatewayApplication } from '../vendor/qwen-audio-agent/server/src/app/gateway-application.mjs'
import { createTaskAnnouncementRuntime } from '../vendor/qwen-audio-agent/server/src/voice/announcement/task-announcement-runtime.mjs'
import { googleLiveProvider } from '../vendor/qwen-audio-agent/server/src/voice/providers/google-live.mjs'
import { logger } from '../vendor/qwen-audio-agent/server/src/core/logger.mjs'
import { createCloseReasonGuard, createLiveFeed } from '../src/agent/index.mjs'

// A rejected API key must stop the reconnect loop (see close-reason.mjs).
const closeReasons = createCloseReasonGuard()
if (!closeReasons.patch(googleLiveProvider)) console.warn('passist: could not patch google auth failure handling')

const intervalMs = Number(process.env.PASSIST_FEED_INTERVAL_MS) || 5000
const speak = process.env.PASSIST_SPEAK_PROGRESS === '1'
let application
const taskAnnouncementFactory = createLiveFeed({
  getTaskManager: () => application.services.taskManager,
  createDefault: createTaskAnnouncementRuntime,
  intervalMs,
  speak,
})
application = createGatewayApplication({ taskAnnouncementFactory, logger: closeReasons.observe(logger) })

export const app = application.app
export const server = application.server
export const services = application.services
export const start = application.start
export const close = application.close
