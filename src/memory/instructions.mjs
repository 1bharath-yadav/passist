import { chmod, copyFile, mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

const KEEP_BACKUPS = 3

/**
 * Installs Passist's ASSISTANT.md into the gateway's config directory.
 * Idempotent. A file that differs is backed up first, so local edits are never lost.
 * @returns {Promise<{status: 'installed'|'unchanged', backup?: string}>}
 */
export async function installInstructions({ source, target, now = Date.now }) {
  const next = await readFile(source, 'utf8')
  const current = await readFile(target, 'utf8').catch(() => null)
  if (current === next) return { status: 'unchanged' }

  await mkdir(dirname(target), { recursive: true })
  let backup
  if (current !== null) {
    backup = `${target}.backup-${now()}`
    await copyFile(target, backup)
    await pruneBackups(target)
  }
  const temp = `${target}.${process.pid}.tmp`
  try {
    await writeFile(temp, next, { mode: 0o600 })
    await chmod(temp, 0o600)
    await rename(temp, target)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
  return { status: 'installed', ...(backup ? { backup } : {}) }
}

/** Keeps the newest few timestamped backups; the one-off `backup-before-*` files are left alone. */
async function pruneBackups(target) {
  const prefix = `${basename(target)}.backup-`
  const stamped = (await readdir(dirname(target))).filter(name => name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)))
  stamped.sort((a, b) => Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)))
  await Promise.all(stamped.slice(0, -KEEP_BACKUPS).map(name => unlink(join(dirname(target), name)).catch(() => {})))
}
