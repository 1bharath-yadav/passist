import test from 'node:test'
import assert from 'node:assert/strict'
import { checkFiles, countLines, HARD_LIMIT, SOFT_LIMIT } from '../check-file-size.mjs'

const lines = n => 'x\n'.repeat(n)
const run = (files, allowlist = {}) => checkFiles(Object.keys(files), { read: path => files[path], allowlist })

test('countLines ignores the trailing newline', () => {
  assert.equal(countLines(''), 0)
  assert.equal(countLines('a\nb\n'), 2)
  assert.equal(countLines('a\nb'), 2)
})

test('a file at the hard limit passes; one line over fails', () => {
  assert.deepEqual(run({ 'a.mjs': lines(HARD_LIMIT) }).failures, [])
  assert.equal(run({ 'a.mjs': lines(HARD_LIMIT + 1) }).failures.length, 1)
})

test('between the soft and hard limit only warns', () => {
  const { failures, warnings } = run({ 'a.mjs': lines(SOFT_LIMIT + 1) })
  assert.equal(failures.length, 0)
  assert.equal(warnings.length, 1)
})

test('allowlisted over-limit files may shrink but not grow, and must leave the list once compliant', () => {
  const allow = { 'big.qml': 600 }
  assert.deepEqual(run({ 'big.qml': lines(600) }, allow).failures, [])
  assert.equal(run({ 'big.qml': lines(601) }, allow).failures.length, 1)
  assert.equal(run({ 'big.qml': lines(100) }, allow).failures.length, 1)
})

test('non-code and vendored files are ignored', () => {
  const big = lines(HARD_LIMIT + 100)
  assert.deepEqual(run({ 'README.md': big, 'vendor/x/y.mjs': big, 'a.svg': big }).failures, [])
})
