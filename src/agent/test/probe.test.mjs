import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { probeEnvironment, probeTcp } from '../index.mjs'

test('probeTcp reports reachable listening ports and closed ports cleanly', async () => {
  const srv = createServer()
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve))
  const { port } = srv.address()
  try {
    const up = await probeTcp(`ws://127.0.0.1:${port}/v1/realtime`)
    assert.equal(up.reachable, true)
    assert.equal(up.port, port)
  } finally {
    await new Promise(resolve => srv.close(resolve))
  }

  const down = await probeTcp(`ws://127.0.0.1:${port}/v1/realtime`, 150)
  assert.equal(down.reachable, false)
})

test('probeEnvironment aggregates gateway health, Ollama models, S2S port, audio, and agent binaries', async () => {
  const fakeFetch = async url => {
    if (url.endsWith('/api/health')) {
      return {
        ok: true,
        async json() {
          return {
            ok: true,
            realtimeProvider: 'speech-to-speech',
            realtimeModel: 'gemma4:e2b',
            backend: { kind: 'opencode', ok: true },
            voiceConfigured: true,
            voiceInput: true,
          }
        },
      }
    }
    if (url.endsWith('/api/tags')) {
      return {
        ok: true,
        async json() {
          return { models: [{ name: 'gemma4:e2b' }, { name: 'lfm3-omni:latest' }] }
        },
      }
    }
    throw new Error(`unexpected URL ${url}`)
  }

  const res = await probeEnvironment({
    env: { PATH: '/usr/bin:/bin' },
    fetchImpl: fakeFetch,
    s2sUrl: 'ws://127.0.0.1:1/v1/realtime',
    agentIds: ['opencode', 'llm', 'none'],
  })

  assert.equal(res.gateway.reachable, true)
  assert.equal(res.gateway.provider, 'speech-to-speech')
  assert.equal(res.ollama.reachable, true)
  assert.deepEqual(res.ollama.models, ['gemma4:e2b', 'lfm3-omni:latest'])
  assert.equal(res.s2s.reachable, false)
  assert.equal(typeof res.audio.pipewire, 'boolean')
  assert.equal(res.agents.llm.installed, true)
  assert.equal(res.agents.none.installed, true)
})
