// Guardrails for the voice model's local tools. A speed bump against mistakes and
// prompt injection (screen text, web pages), not a sandbox: the shell tool still
// runs as the user.
import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'

export class ToolError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

const SECRET_DIRS = ['.ssh', '.gnupg', '.aws', '.config/qwaudio', '.config/gh', '.local/share/keyrings', '.password-store']
const SECRET_FILES = ['.netrc', '.npmrc', '.pypirc', '.git-credentials', '.docker/config.json']
const SECRET_NAME = /^(\.env(\.(?!example$|sample$|template$).+)?|id_(rsa|ed25519|ecdsa)|.+\.(pem|key|p12|pfx|kdbx))$/i
const STARTUP_FILES = ['.bashrc', '.bash_profile', '.zshrc', '.zprofile', '.profile']
const STARTUP_DIRS = ['.config/systemd', '.config/autostart']
const SECRET_ENV = /(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i

const DENIED_COMMANDS = [
  [/\brm\s+(-\S+\s+)*(\/|~|\$HOME|\/\*|~\/\*)(\s|$)/, 'deleting the root or home directory'],
  [/\bmkfs(\.\w+)?\b/, 'formatting a filesystem'],
  [/\bdd\b[^\n|;]*\bof=\/dev\//, 'writing to a block device'],
  [/>\s*\/dev\/(sd|nvme|vd|mmcblk)/, 'writing to a block device'],
  [/\b(shutdown|reboot|poweroff|halt)\b/, 'powering off the machine'],
  [/:\(\)\s*\{/, 'a fork bomb'],
  [/\bchmod\s+-R\s+0?777\s+\//, 'opening permissions on the root'],
  [/\b(curl|wget)\b[^\n|;]*\|\s*(sudo\s+)?(ba|z)?sh\b/, 'piping a download into a shell'],
  [/\bbase64\b[^\n|;]*\|\s*(sudo\s+)?(ba|z)?sh\b/, 'executing decoded shell payloads'],
  [/\bsudo\b/, 'using sudo'],
  [/qwaudio[^\n]*config\.env|\.ssh\/|\.gnupg\/|\.aws\/|\.config\/gh\/|\.local\/share\/keyrings|\.password-store\b|\.(?:netrc|npmrc|pypirc|git-credentials)\b|\.docker\/config\.json\b|(?:^|[\s/"'~])\.env(?:\.(?!example\b|sample\b|template\b)[\w.-]+)?(?=$|[\s"';|&])|(?:^|[\s/"'~])id_(?:rsa|ed25519|ecdsa)\b/, 'reading credential files'],
]

export function expandPath(input, home) {
  if (typeof input !== 'string' || !input.trim() || input.length > 4096) throw new ToolError('invalid_arguments', 'path must be a non-empty string.')
  const text = input.trim()
  if (text === '~') return home
  if (text.startsWith('~/')) return join(home, text.slice(2))
  return isAbsolute(text) ? resolve(text) : resolve(home, text)
}

/** realpath that also works for a path that does not exist yet (resolves its nearest existing parent). */
export async function realPath(path) {
  try {
    return await realpath(path)
  } catch (error) {
    if (error.code !== 'ENOENT' || dirname(path) === path) throw error
    return join(await realPath(dirname(path)), basename(path))
  }
}

const isUnder = (path, dir) => path === dir || path.startsWith(dir + sep)

/** Canonical path if the tool may touch it, otherwise a `path_denied` ToolError. */
export async function guardPath(input, { home, tmp = '/tmp', write = false }) {
  const homeReal = await realPath(home)
  const path = await realPath(expandPath(input, home))
  const underHome = key => join(homeReal, key)
  const secret = SECRET_DIRS.some(dir => isUnder(path, underHome(dir)))
    || SECRET_FILES.some(file => path === underHome(file))
    || SECRET_NAME.test(basename(path))
  if (secret) throw new ToolError('path_denied', 'That path holds credentials and is off limits.')
  if (!write) return path
  const tmpReal = await realPath(tmp)
  if (!isUnder(path, homeReal) && !isUnder(path, tmpReal)) throw new ToolError('path_denied', 'Writes are limited to the home directory and /tmp.')
  if (STARTUP_FILES.some(file => path === underHome(file)) || STARTUP_DIRS.some(dir => isUnder(path, underHome(dir)))) {
    throw new ToolError('path_denied', 'Shell startup and service files cannot be written.')
  }
  return path
}

/** Reason string when the command is refused, otherwise null. */
export function deniedCommand(command) {
  for (const [pattern, reason] of DENIED_COMMANDS) if (pattern.test(command)) return reason
  return null
}

/** Environment for child processes without credentials the shell has no need for. */
export function scrubEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([name, value]) => value !== undefined && !SECRET_ENV.test(name)))
}
