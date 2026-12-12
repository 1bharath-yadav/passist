import { join } from 'node:path'
import { qwaudioDir } from '../memory/index.mjs'
import { runCommand } from './exec.mjs'
import { deniedCommand, guardPath, scrubEnv, ToolError } from './policy.mjs'
import { optionalInt, requireString } from './validate.mjs'

/** @param {string} guide where scripts/configure.mjs installs the Glint guide */
const describe = guide => 'Run a bash command as the user and return exit_code, stdout and stderr (last 6 KB each). '
  + 'No stdin (heredocs inside the command work). Default timeout 20 s, max 120 s; the command is killed after that. '
  + 'This is how you act: call it as many times in a row as the job needs, reading each result and continuing '
  + 'until the whole request is done. Do not stop after one call, ask permission for harmless steps, or say you cannot '
  + 'before a command has failed. A failed command: read stderr, fix, retry. '
  + 'CLIs on PATH: ls, git, grim, agent-desktop, and glint-cli, which draws on the screen overlay: '
  + 'pointing, highlighting, live animations, 3D models, diagrams. '
  + `Before drawing anything beyond point or highlight, run: cat ${guide}`

const definition = guide => ({
  name: 'shell',
  description: describe(guide),
  inputSchema: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'Bash command line.' },
      cwd: { type: 'string', description: 'Working directory (default: home).' },
      timeout_s: { type: 'integer', description: 'Seconds before the command is killed, 1 to 120 (default 20).' },
    },
    required: ['command'],
  },
})

async function run(args, { home, env }) {
  const command = requireString(args, 'command', { max: 4000 })
  const refused = deniedCommand(command)
  if (refused) throw new ToolError('command_denied', `Refused: ${refused}.`)
  const cwd = args.cwd === undefined ? home : await guardPath(requireString(args, 'cwd'), { home })
  const timeoutS = optionalInt(args, 'timeout_s', { min: 1, max: 120, fallback: 20 })
  const started = Date.now()
  const result = await runCommand('bash', ['-c', command], { cwd, env: scrubEnv(env), timeoutMs: timeoutS * 1000 })
  return {
    exit_code: result.code,
    ...(result.signal ? { signal: result.signal } : {}),
    stdout: result.stdout.toString('utf8'),
    stderr: result.stderr.toString('utf8'),
    ...(result.timedOut ? { timed_out: true } : {}),
    ...(result.truncated ? { truncated: true } : {}),
    duration_ms: Date.now() - started,
  }
}

export const createShellTool = ({ guide = join(qwaudioDir(), 'glint-guide.md') } = {}) => ({ definition: definition(guide), run })
