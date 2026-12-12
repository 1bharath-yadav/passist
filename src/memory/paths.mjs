import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/** qwen-audio-agent's user config directory (credentials, ASSISTANT.md, data/). */
export function qwaudioDir(env = process.env, home = homedir()) {
  return env.QWAUDIO_CONFIG_DIR
    ? resolve(env.QWAUDIO_CONFIG_DIR)
    : join(env.XDG_CONFIG_HOME || join(home, '.config'), 'qwaudio')
}

/**
 * The files that shape the voice model, highest priority first. The gateway's own
 * PROMPT.md (runtime rules) outranks all of them; Passist never edits it.
 */
export function memoryFiles(dir = qwaudioDir()) {
  return {
    user: join(dir, 'data', 'USER.md'),         // the user's own overrides: name, tone, defaults
    assistant: join(dir, 'ASSISTANT.md'),       // Passist's default persona and tool guidance
    memory: join(dir, 'data', 'MEMORY.md'),     // facts the assistant learned; background only
  }
}
