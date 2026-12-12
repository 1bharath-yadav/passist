#!/usr/bin/env node
// Hard enforcement of the file-size rule in AGENTS.md.
//   node scripts/check-file-size.mjs            every tracked code file (CI)
//   node scripts/check-file-size.mjs --staged   staged content only (pre-commit)
// Soft limit 500 warns, hard limit 550 fails. A file already over the hard limit may
// stay only while listed in scripts/file-size-allowlist.json, and may never grow.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const SOFT_LIMIT = 500
export const HARD_LIMIT = 550
const CODE = new Set(['.mjs', '.js', '.cjs', '.ts', '.qml', '.sh', '.ps1', '.py'])
const SKIPPED = /^(vendor|\.backups|\.gitnexus|\.superpowers)\//

export const countLines = text => (text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0))
export const isChecked = path => CODE.has(extname(path)) && !SKIPPED.test(path)

/** @returns {{failures: string[], warnings: string[]}} */
export function checkFiles(files, { read, allowlist = {} }) {
  const failures = [], warnings = []
  for (const path of files.filter(isChecked)) {
    const lines = countLines(read(path))
    const ceiling = allowlist[path]
    if (lines > HARD_LIMIT) {
      if (ceiling === undefined) failures.push(`${path}: ${lines} lines (hard limit ${HARD_LIMIT}). Split it into single-responsibility modules.`)
      else if (lines > ceiling) failures.push(`${path}: grew to ${lines} lines; its allowlist ceiling is ${ceiling}. Allowlisted files may only shrink.`)
      else warnings.push(`${path}: ${lines} lines, allowlisted over-limit file. Split it, then lower or remove its allowlist entry.`)
    } else if (ceiling !== undefined) {
      failures.push(`${path}: ${lines} lines is within the limit; remove it from scripts/file-size-allowlist.json.`)
    } else if (lines > SOFT_LIMIT) {
      warnings.push(`${path}: ${lines} lines (soft limit ${SOFT_LIMIT}). Plan a split before it reaches ${HARD_LIMIT}.`)
    }
  }
  return { failures, warnings }
}

function main() {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 })
  const staged = process.argv.includes('--staged')
  const files = (staged ? git('diff', '--cached', '--name-only', '--diff-filter=ACM') : git('ls-files'))
    .split('\n').filter(Boolean).filter(path => staged || existsSync(join(root, path))) // tracked but deleted in the worktree
  const allowlist = JSON.parse(readFileSync(join(root, 'scripts/file-size-allowlist.json'), 'utf8'))
  const read = staged ? path => git('show', `:${path}`) : path => readFileSync(join(root, path), 'utf8')
  const { failures, warnings } = checkFiles(files, { read, allowlist })
  for (const message of warnings) console.warn(`warning: ${message}`)
  for (const message of failures) console.error(`error: ${message}`)
  process.exit(failures.length ? 1 : 0)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
