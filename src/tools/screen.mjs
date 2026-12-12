import { chmod, mkdir, readdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runCommand } from './exec.mjs'
import { ToolError } from './policy.mjs'
import { optionalEnum } from './validate.mjs'

const MAX_JPEG_BYTES = 180 * 1024 // base64 of this fits the gateway's 256 KB image limit
const SCALES = [0.6, 0.45, 0.3, 0.2]
const KEEP_SHOTS = 10

const definition = {
  name: 'screenshot',
  description: 'Capture the screen with grim and show it to you. target: screen (all outputs, default), '
    + 'window (the focused window) or region (the user drags a selection with slurp). '
    + 'Also saves a JPEG and returns its path so an agent can use it. Look at the image on your next turn.',
  inputSchema: {
    type: 'object',
    properties: {
      target: { type: 'string', enum: ['screen', 'window', 'region'], description: 'What to capture (default screen).' },
    },
  },
}

async function geometryFor(target, run) {
  if (target === 'screen') return null
  if (target === 'region') {
    const picked = await run('slurp', [], { timeoutMs: 30_000 })
    const geometry = picked.stdout.toString().trim()
    if (picked.code !== 0 || !geometry) throw new ToolError('selection_cancelled', 'No region was selected.')
    return geometry
  }
  const active = await run('hyprctl', ['activewindow', '-j'])
  let window
  try { window = JSON.parse(active.stdout.toString() || '{}') } catch { window = {} }
  if (!window.at || !window.size) throw new ToolError('no_active_window', 'There is no focused window to capture.')
  return `${window.at[0]},${window.at[1]} ${window.size[0]}x${window.size[1]}`
}

async function capture(geometry, run) {
  for (const scale of SCALES) {
    const args = ['-t', 'jpeg', '-q', '70', '-s', String(scale), ...(geometry ? ['-g', geometry] : []), '-']
    const shot = await run('grim', args, { timeoutMs: 15_000, maxBytes: 8 * 1024 * 1024 })
    if (shot.code !== 0) throw new ToolError('capture_failed', shot.stderr.toString().trim().slice(0, 300) || 'grim failed.')
    if (!shot.truncated && shot.stdout.length <= MAX_JPEG_BYTES) return shot.stdout
  }
  throw new ToolError('image_too_large', 'The capture is too large even when scaled down; pick a smaller region.')
}

async function keepRecent(dir) {
  const files = (await readdir(dir)).filter(name => name.startsWith('shot-')).sort()
  await Promise.all(files.slice(0, -KEEP_SHOTS).map(name => unlink(join(dir, name)).catch(() => {})))
}

/** @param {{sendImage: (base64: string) => boolean, outDir: string, run?: typeof runCommand, now?: () => number}} deps */
export function createScreenTool({ sendImage, outDir, run = runCommand, now = Date.now }) {
  return {
    definition,
    async run(args, { env }) {
      const target = optionalEnum(args, 'target', ['screen', 'window', 'region'], 'screen')
      const exec = (file, fileArgs, options) => run(file, fileArgs, { env, ...options }).catch(error => {
        throw new ToolError('tool_missing', `${file} could not run: ${error.message}`)
      })
      const jpeg = await capture(await geometryFor(target, exec), exec)
      await mkdir(outDir, { recursive: true, mode: 0o700 })
      const saved = join(outDir, `shot-${String(now()).padStart(14, '0')}.jpg`)
      await writeFile(saved, jpeg, { mode: 0o600 })
      await chmod(saved, 0o600)
      await keepRecent(outDir).catch(() => {})
      return { target, saved, bytes: jpeg.length, attached: sendImage(jpeg.toString('base64')) === true }
    },
  }
}
