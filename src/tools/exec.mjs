import { spawn } from 'node:child_process'

/** Keeps only the last `max` bytes written to it. */
function tailCollector(max) {
  let chunks = [], size = 0, truncated = false
  return {
    push(chunk) {
      chunks.push(chunk)
      size += chunk.length
      if (size > max * 2) { chunks = [Buffer.concat(chunks).subarray(-max)]; size = chunks[0].length; truncated = true }
    },
    result() {
      const all = Buffer.concat(chunks)
      return { data: all.length > max ? all.subarray(-max) : all, truncated: truncated || all.length > max }
    },
  }
}

/**
 * Runs a program with a hard deadline. The whole process group is killed on timeout,
 * so `bash -c "sleep 100 & wait"` cannot outlive the call.
 * @returns {Promise<{code: number|null, signal: string|null, stdout: Buffer, stderr: Buffer, timedOut: boolean, truncated: boolean}>}
 */
export function runCommand(file, args, { cwd, env, timeoutMs = 20_000, maxBytes = 6_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const out = tailCollector(maxBytes), err = tailCollector(maxBytes)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
    }, timeoutMs)
    child.stdout.on('data', chunk => out.push(chunk))
    child.stderr.on('data', chunk => err.push(chunk))
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('close', (code, signal) => {
      clearTimeout(timer)
      const stdout = out.result(), stderr = err.result()
      resolve({ code, signal, stdout: stdout.data, stderr: stderr.data, timedOut, truncated: stdout.truncated || stderr.truncated })
    })
  })
}
