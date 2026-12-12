import test from 'node:test'
import assert from 'node:assert/strict'
import { createCloseReasonGuard } from '../close-reason.mjs'

const logger = () => ({ info() {}, warn() {}, child: () => logger() })

function setup() {
  const guard = createCloseReasonGuard()
  const provider = { isConfigured: () => true, missingConfigurationMessage: 'missing' }
  assert.equal(guard.patch(provider), true)
  const log = guard.observe(logger()).child({ sessionId: 's' })
  const close = (code, reason) => log.warn('realtime.transport_closed', { code, reason })
  return { provider, close }
}

test('a rejected API key stops the provider and reports the reason', () => {
  const { provider, close } = setup()
  close(1008, 'Your API key was reported as leaked. Please use another API key.')
  assert.equal(provider.isConfigured(), false)
  assert.match(provider.missingConfigurationMessage, /reported as leaked.*restart Passist/)
})

test('transient closes stay retryable', () => {
  const { provider, close } = setup()
  close(1006, '')
  close(1011, 'Resource has been exhausted')
  close(1000, 'API key')
  assert.equal(provider.isConfigured(), true)
  assert.equal(provider.missingConfigurationMessage, 'missing')
})
