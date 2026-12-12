import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveAudioPython, venvPython } from '../audio-python.mjs'

test('an explicit $PYTHON always wins', () => {
  assert.equal(resolveAudioPython({ env: { PYTHON: '/opt/py' }, home: '/h', exists: () => true }), '/opt/py')
})

test('the private venv is used when it exists', () => {
  assert.equal(resolveAudioPython({ env: {}, home: '/h', exists: p => p === '/h/.local/share/passist/venv/bin/python' }), venvPython('/h'))
})

test('without either, QAA keeps its own default (undefined)', () => {
  assert.equal(resolveAudioPython({ env: {}, home: '/h', exists: () => false }), undefined)
})
