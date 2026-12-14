// Unified permission risk policy shared by Passist client tools and QAA backend
// ACP permission requests (`Ask` | `Ask Higher Risk` | `Yolo`).

export function normalizePermissionMode(value) {
  const clean = String(value || '').trim().toLowerCase()
  if (clean === 'ask' || clean === 'native') return 'ask'
  if (clean === 'yolo' || clean === 'full') return 'yolo'
  return 'ask-higher-risk'
}

const SHELL_UNSAFE_SYNTAX = /[;\n`&|<>]|\$\(/
const READ_COMMANDS = new Set([
  'ls', 'pwd', 'cat', 'head', 'tail', 'wc', 'grep', 'stat',
  'file', 'which', 'type', 'echo', 'printf', 'date', 'uname', 'df', 'free',
  'ps', 'pgrep', 'ss', 'id', 'whoami', 'printenv', 'glint-cli',
])
const FIND_MUTATING_FLAGS = new Set([
  '-exec', '-execdir', '-ok', '-okdir', '-delete', '-fprint', '-fprint0', '-fprintf', '-fls',
])
const HYPRCTL_READ_SUBCOMMANDS = new Set([
  'clients', 'activewindow', 'workspaces', 'activeworkspace', 'monitors',
  'devices', 'layers', 'version', 'getoption', 'cursorpos', 'binds', 'splash',
])
const IP_READ_OBJECTS = new Set([
  'a', 'addr', 'address', 'l', 'link', 'r', 'ro', 'route', 'n', 'neigh', 'neighbour', 'ru', 'rule', 'maddr', 'mroute',
])
const IP_READ_ACTIONS = new Set(['show', 'list', 'lst', 'get'])
const GIT_BRANCH_READ_FLAGS = new Set([
  '-a', '--all', '-r', '--remotes', '-v', '-vv', '--verbose', '--show-current', '--list', '--abbrev', '--no-abbrev', '--color', '--no-color',
])

function isReadOnlyShellCommand(command) {
  const trimmed = String(command || '').trim()
  if (!trimmed || SHELL_UNSAFE_SYNTAX.test(trimmed)) return false
  const tokens = trimmed.split(/\s+/)
  const bin = tokens[0]?.replace(/^.*\//, '')
  if (!bin) return false
  if (READ_COMMANDS.has(bin)) return true
  if (bin === 'env') return tokens.length === 1
  if (bin === 'rg') return !tokens.slice(1).some(t => /^--pre(?:-glob)?(?:=|$)/.test(t))
  if (bin === 'find') return !tokens.slice(1).some(t => FIND_MUTATING_FLAGS.has(t.toLowerCase()))
  if (bin === 'fd') return !tokens.slice(1).some(t => /^(?:-[^-]*[xX]|--exec(?:-batch)?(?:=|$))/.test(t))
  if (bin === 'ip') {
    const rest = tokens.slice(1)
    if (rest.some(t => /^(?:-b$|-batch(?:=|$)|--batch(?:=|$))/.test(t))) return false
    const pos = rest.filter(t => !t.startsWith('-'))
    if (pos.length === 0 || !IP_READ_OBJECTS.has(pos[0])) return false
    return pos.length < 2 || IP_READ_ACTIONS.has(pos[1])
  }
  if (bin === 'hyprctl') {
    const sub = tokens.slice(1).find(t => !t.startsWith('-'))
    return Boolean(sub && HYPRCTL_READ_SUBCOMMANDS.has(sub))
  }
  if (bin === 'git') {
    const sub = tokens[1]
    if (!['status', 'log', 'diff', 'show', 'branch', 'rev-parse'].includes(sub)) return false
    if (sub === 'branch') return tokens.slice(2).every(t => GIT_BRANCH_READ_FLAGS.has(t))
    return !tokens.slice(2).some(t => /^--(?:output(?:=|$)|ext-diff$|exec(?:=|$))/.test(t))
  }
  if (bin === 'systemctl') {
    const rest = tokens.slice(1)
    if (rest.some(t => /^(-[HM]|--(?:host|machine|root)(?:=|$))/.test(t))) return false
    const sub = rest.find(t => !t.startsWith('-'))
    return sub === 'status' || sub === 'is-active'
  }
  if (bin === 'agent-desktop') return ['snapshot', 'status', 'find', 'get'].includes(tokens[1])
  if (bin === 'ollama') return ['list', 'ps', 'show'].includes(tokens[1])
  if (bin === 'passist-ctl') return ['voice-state', 'doctor', 'models'].includes(tokens[1]) && !tokens.includes('pull') && !tokens.includes('use')
  return false
}

export function classifyClientToolRisk(name, args = {}) {
  switch (name) {
    case 'read_file':
    case 'screenshot':
      return 'low'
    case 'write_file':
      return 'high'
    case 'shell':
      return isReadOnlyShellCommand(args?.command) ? 'low' : 'high'
    default:
      return 'high'
  }
}

export function shouldConfirmClientTool({ name, args = {}, mode = 'ask-higher-risk', sessionAllowed = new Set() } = {}) {
  const normalized = normalizePermissionMode(mode)
  if (normalized === 'yolo') return false
  if (sessionAllowed.has(name) || sessionAllowed.has('*')) return false
  if (normalized === 'ask') return true
  return classifyClientToolRisk(name, args) === 'high'
}

const LOW_RISK_BACKEND_KINDS = new Set(['read', 'search', 'fetch', 'think', 'list', 'inspect'])

export function classifyBackendPermissionRisk(permission) {
  const kind = String(permission?.operation?.kind || permission?.category || '').trim().toLowerCase()
  return LOW_RISK_BACKEND_KINDS.has(kind) ? 'low' : 'high'
}

export function shouldConfirmBackendPermission({ permission, mode = 'ask-higher-risk', sessionAllowed = false } = {}) {
  const normalized = normalizePermissionMode(mode)
  if (normalized === 'yolo' || sessionAllowed) return false
  if (normalized === 'ask') return true
  return classifyBackendPermissionRisk(permission) === 'high'
}

export function summarizeToolAction(name, args = {}) {
  if (name === 'shell') {
    const cmd = String(args?.command || '').replace(/\s+/g, ' ').trim()
    return `Run shell: ${cmd.length > 110 ? `${cmd.slice(0, 109)}…` : cmd}`
  }
  if (name === 'write_file') {
    const verb = args?.append ? 'Append' : (args?.overwrite ? 'Overwrite' : 'Write')
    return `${verb} file: ${String(args?.path || '')}`
  }
  if (name === 'read_file') return `Read file: ${String(args?.path || '')}`
  if (name === 'screenshot') return `Take screenshot (${String(args?.target || 'screen')})`
  return `Run ${name}`
}
