// Which Python runs QAA's PortAudio helper. $PYTHON wins (QAA's own override);
// otherwise Passist's private venv if it exists (distros that mark the system
// Python "externally managed" cannot pip-install sounddevice into it);
// otherwise undefined, so QAA falls back to `python3`.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const venvPython = (home = homedir()) => join(home, '.local', 'share', 'passist', 'venv', 'bin', 'python')

export function resolveAudioPython({ env = process.env, home = homedir(), exists = existsSync } = {}) {
  if (env.PYTHON) return env.PYTHON
  const venv = venvPython(home)
  return exists(venv) ? venv : undefined
}
