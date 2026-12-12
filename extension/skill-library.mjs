// Overrides QAA's ensureBackendSkills to avoid blocking gateway startup on git clones.
import { ensureBackendSkills as upstreamEnsure } from '../vendor/qwen-audio-agent/shared/skill-library.mjs'

export * from '../vendor/qwen-audio-agent/shared/skill-library.mjs'

export function ensureBackendSkills({ protocol, ...rest } = {}) {
  if (process.env.PASSIST_SYNC_SKILLS === '1') {
    return upstreamEnsure({ protocol, ...rest })
  }
  return { refreshed: false, reason: 'passist-startup-skip' }
}
