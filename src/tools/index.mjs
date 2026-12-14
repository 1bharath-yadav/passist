// Tool-calling layer: tools the voice model can call.
//   createToolbox  read_file / write_file / shell / screenshot, declared as GCP client tools
//   linkCli        put another project's CLI (glint-cli) on PATH for the shell tool
export { createToolbox } from './toolbox.mjs'
export { linkCli } from './cli-link.mjs'
export {
  classifyBackendPermissionRisk,
  classifyClientToolRisk,
  normalizePermissionMode,
  shouldConfirmBackendPermission,
  shouldConfirmClientTool,
  summarizeToolAction,
} from './risk.mjs'
