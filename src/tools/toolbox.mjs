import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFileTools } from './files.mjs'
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
 * @param {{sendImage?: (base64: string) => boolean}} [deps]
 */
export function createToolbox({ home = homedir(), env = process.env, sendImage = () => false, outDir } = {}) {
  const context = { home, env, tmp: tmpdir() }
  const shots = outDir ?? join(env.XDG_RUNTIME_DIR || tmpdir(), 'passist', 'shots')
  const names = enabledNames(env.PASSIST_TOOLS)
  const tools = [...createFileTools(), createShellTool(), createScreenTool({ sendImage, outDir: shots })]
    .filter(tool => !names || names.has(tool.definition.name))
  const byAction = new Map(tools.map(tool => [ACTION_PREFIX + tool.definition.name, tool]))

  return {
    definitions: tools.map(tool => tool.definition),

    /** GatewayClient `onAction` handler: undefined for actions that are not ours. */
    async handle(event) {
      const tool = byAction.get(event?.name)
      if (!tool) return undefined
      try {
        const args = event.arguments && typeof event.arguments === 'object' && !Array.isArray(event.arguments) ? event.arguments : {}
        return { status: 'completed', output: await tool.run(args, context) }
      } catch (error) {
        return { status: 'failed', error: { code: String(error.code || 'tool_failed').slice(0, 80), message: String(error.message || error).slice(0, 500) } }
      }
    },
  }
}
