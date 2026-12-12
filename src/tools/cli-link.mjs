import { access, constants, lstat, mkdir, readlink, symlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'

/**
 * Makes another project's CLI callable by name from the shell tool (e.g. glint-cli)
 * with a symlink in the user's bin directory. Never replaces anything that is not
 * already this link.
 * @returns {Promise<{status: 'linked'|'unchanged'|'exists'|'missing', target?: string}>}
 */
export async function linkCli({ source, binDir, name }) {
  try { await access(source, constants.X_OK) } catch { return { status: 'missing' } }
  const target = join(binDir, name)
  const existing = await lstat(target).catch(() => null)
  if (existing) {
    const ours = existing.isSymbolicLink() && resolve(binDir, await readlink(target)) === resolve(source)
    return { status: ours ? 'unchanged' : 'exists', target }
  }
  await mkdir(binDir, { recursive: true })
  await symlink(resolve(source), target)
  return { status: 'linked', target }
}
