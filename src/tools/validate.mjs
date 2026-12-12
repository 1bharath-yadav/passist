import { ToolError } from './policy.mjs'

const invalid = message => new ToolError('invalid_arguments', message)

export function requireString(args, key, { max = 4096 } = {}) {
  const value = args[key]
  if (typeof value !== 'string' || value.length === 0) throw invalid(`${key} must be a non-empty string.`)
  if (value.length > max) throw invalid(`${key} is too long (max ${max} characters).`)
  return value
}

export function optionalInt(args, key, { min, max, fallback }) {
  const value = args[key]
  if (value === undefined || value === null) return fallback
  if (!Number.isInteger(value) || value < min || value > max) throw invalid(`${key} must be an integer from ${min} to ${max}.`)
  return value
}

export function optionalEnum(args, key, allowed, fallback) {
  const value = args[key]
  if (value === undefined || value === null) return fallback
  if (!allowed.includes(value)) throw invalid(`${key} must be one of: ${allowed.join(', ')}.`)
  return value
}

export const optionalBool = (args, key) => args[key] === true
