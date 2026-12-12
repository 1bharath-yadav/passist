import { appendFile, mkdir, open, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { guardPath, ToolError } from './policy.mjs'
import { optionalBool, optionalInt, requireString } from './validate.mjs'

const DEFAULT_READ = 8 * 1024
const MAX_READ = 32 * 1024
const MAX_WRITE = 256 * 1024

const readDefinition = {
  name: 'read_file',
  description: 'Read a text file. Returns up to 8 KB by default (max 32 KB via length); page with offset. '
    + 'Refuses binary files and credential files. Use shell with ls for directories.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Absolute path or ~/path.' },
      offset: { type: 'integer', description: 'Byte offset to start at (default 0).' },
      length: { type: 'integer', description: 'Bytes to read, 1 to 32768 (default 8192).' },
    },
    required: ['path'],
  },
}

const writeDefinition = {
  name: 'write_file',
  description: 'Create or modify a text file under the home directory or /tmp (max 256 KB). '
    + 'Refuses to replace an existing file unless overwrite is true; append adds to the end.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Absolute path or ~/path. Parent folders are created.' },
      content: { type: 'string', description: 'Text to write.' },
      overwrite: { type: 'boolean', description: 'Replace the file if it exists.' },
      append: { type: 'boolean', description: 'Add to the end of the file instead of replacing it.' },
    },
    required: ['path', 'content'],
  },
}

async function readFileTool(args, { home }) {
  const path = await guardPath(requireString(args, 'path'), { home })
  const offset = optionalInt(args, 'offset', { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 })
  const length = optionalInt(args, 'length', { min: 1, max: MAX_READ, fallback: DEFAULT_READ })
  const info = await stat(path).catch(() => { throw new ToolError('not_found', `No such file: ${path}`) })
  if (info.isDirectory()) throw new ToolError('is_directory', `${path} is a directory; list it with shell (ls).`)
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(Math.min(length, Math.max(0, info.size - offset)))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset)
    const data = buffer.subarray(0, bytesRead)
    if (data.subarray(0, 8192).includes(0)) throw new ToolError('binary_file', `${path} looks like a binary file.`)
    return { path, size: info.size, offset, content: data.toString('utf8'), truncated: offset + bytesRead < info.size }
  } finally {
    await handle.close()
  }
}

async function writeFileTool(args, { home, tmp }) {
  const path = await guardPath(requireString(args, 'path'), { home, tmp, write: true })
  if (typeof args.content !== 'string') throw new ToolError('invalid_arguments', 'content must be a string.')
  const content = args.content
  if (Buffer.byteLength(content) > MAX_WRITE) throw new ToolError('too_large', `content exceeds ${MAX_WRITE} bytes.`)
  const append = optionalBool(args, 'append')
  const existing = await stat(path).catch(() => null)
  if (existing?.isDirectory()) throw new ToolError('is_directory', `${path} is a directory.`)
  if (existing && !append && !optionalBool(args, 'overwrite')) {
    throw new ToolError('exists', `${path} already exists. Pass overwrite true to replace it or append true to add to it.`)
  }
  await mkdir(dirname(path), { recursive: true })
  if (append) await appendFile(path, content)
  else {
    // Write beside the target and rename, so a crash never leaves a half-written file.
    const temp = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`)
    try {
      await writeFile(temp, content, { mode: existing?.mode ?? 0o644 })
      await rename(temp, path)
    } catch (error) {
      await unlink(temp).catch(() => {})
      throw error
    }
  }
  return { path, bytes: Buffer.byteLength(content), created: !existing }
}

export const createFileTools = () => [
  { definition: readDefinition, run: readFileTool },
  { definition: writeDefinition, run: writeFileTool },
]
