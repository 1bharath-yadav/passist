import { randomUUID } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFileTools } from './files.mjs'
import { deniedCommand, ToolError } from './policy.mjs'
import { classifyClientToolRisk, normalizePermissionMode, shouldConfirmClientTool, summarizeToolAction } from './risk.mjs'
import { createScreenTool } from './screen.mjs'
import { createShellTool } from './shell.mjs'

const ACTION_PREFIX = 'client.tool.'

/** PASSIST_TOOLS: unset = all, "none" = no local tools, otherwise a comma list of tool names. */
function enabledNames(setting) {
  if (setting === undefined || setting.trim() === '') return null
  if (setting.trim() === 'none') return new Set()
  return new Set(setting.split(',').map(name => name.trim()).filter(Boolean))
}

/**
 * The voice model's local tools, declared to the gateway as client-owned tools
 * (GCP `tools` in session.hello; calls arrive as `client.tool.<name>` actions).
 * @param {{sendImage?: (base64: string) => boolean, permissionMode?: string, confirm?: (req: object) => Promise<'once'|'always'|'reject'>}} [deps]
 */
export function createToolbox({
  home = homedir(),
  env = process.env,
  sendImage = () => false,
  outDir,
  permissionMode = env.PASSIST_PERMISSION_MODE,
  enabledTools = env.PASSIST_TOOLS,
  confirm = null,
} = {}) {
  const context = { home, env, tmp: tmpdir() }
  const shots = outDir ?? join(env.XDG_RUNTIME_DIR || tmpdir(), 'passist', 'shots')
  const allTools = [...createFileTools(), createShellTool(), createScreenTool({ sendImage, outDir: shots })]
  let tools = []
  let byAction = new Map()
  const applyEnabledTools = setting => {
    const names = enabledNames(setting)
    tools = allTools.filter(tool => !names || names.has(tool.definition.name))
    byAction = new Map(tools.map(tool => [ACTION_PREFIX + tool.definition.name, tool]))
  }
  applyEnabledTools(enabledTools)
  let mode = normalizePermissionMode(permissionMode)
  const sessionAllowed = new Set()

  return {
    get definitions() { return tools.map(tool => tool.definition) },
    setPermissionMode(nextMode) { mode = normalizePermissionMode(nextMode); sessionAllowed.clear() },
    getPermissionMode: () => mode,
    setEnabledTools(setting) { applyEnabledTools(setting) },

    /** GatewayClient `onAction` handler: undefined for actions that are not ours. */
    async handle(event) {
      const tool = byAction.get(event?.name)
      if (!tool) return undefined
      const toolName = tool.definition.name
      try {
        const args = event.arguments && typeof event.arguments === 'object' && !Array.isArray(event.arguments) ? event.arguments : {}
        // Hard blocks always run before asking confirmation.
        if (toolName === 'shell' && typeof args.command === 'string') {
          const refused = deniedCommand(args.command)
          if (refused) throw new ToolError('command_denied', `Refused: ${refused}.`)
        }
        if (confirm && shouldConfirmClientTool({ name: toolName, args, mode, sessionAllowed })) {
          const risk = classifyClientToolRisk(toolName, args)
          const decision = await confirm({
            id: `tool_${randomUUID().slice(0, 12)}`,
            source: 'client_tool',
            tool: toolName,
            args,
            risk,
            summary: summarizeToolAction(toolName, args),
          })
          if (decision === 'always') sessionAllowed.add(toolName)
          else if (decision !== 'once' && decision !== 'task') {
            throw new ToolError('permission_denied', 'Action was denied by user.')
          }
        }
        return { status: 'completed', output: await tool.run(args, context) }
      } catch (error) {
        return { status: 'failed', error: { code: String(error.code || 'tool_failed').slice(0, 80), message: String(error.message || error).slice(0, 500) } }
      }
    },
  }
}
