// Normalizes raw QAA / provider / backend errors (including upstream Mandarin
// diagnostics) into concise, actionable English messages and structured codes.

const MANDARIN_RULES = [
  [/Gateway\s*启动被拒绝[，,:]?\s*(.*)/i, m => `Gateway setup incomplete: ${translateRemainder(m[1])}`],
  [/请先选择\s*([^\s并]+)\s*并配置\s*(\S+)/i, m => `Select ${m[1]} and configure ${m[2]} first.`],
  [/连接\s*(.+?)\s*超时/i, m => `Timed out connecting to ${m[1].trim()}.`],
  [/连接已关闭/i, () => 'Connection closed.'],
  [/实时语音连接恢复失败[：:]?\s*(.*)/i, m => `Voice connection recovery failed${m[1] ? `: ${translateRemainder(m[1])}` : '.'}`],
  [/实时模型没有开始回复/i, () => 'The voice model did not respond in time. Please try again.'],
  [/不支持的实时语音服务|不支持的\s*Realtime\s*模型/i, () => 'Unsupported realtime voice model or provider.'],
  [/不支持离散文本或文件输入/i, () => 'This voice provider does not support typed text or file input.'],
  [/不支持\s*Function Call\s*结果回注/i, () => 'This voice provider does not support returning tool results.'],
  [/创建对话项失败/i, () => 'Could not add conversation item.'],
  [/Gateway\s*已由另一个\s*Client\s*使用/i, () => 'Another Passist client already holds the gateway session.'],
  [/当前客户端已休眠/i, () => 'The assistant is sleeping; wake it before sending messages.'],
  [/未受理本次输入/i, () => 'Input could not be accepted; check backend or connection status.'],
  [/当前未配置后台\s*Agent/i, () => 'No backend agent is configured.'],
  [/后台服务启动超时/i, () => 'Backend agent timed out during startup.'],
  [/后台\s*Agent\s*不支持恢复/i, () => 'The backend agent cannot resume this session.'],
  [/原(?:后台|协调)会话(?:已不可用|不可用或不兼容|无法恢复)/i, () => 'Previous backend session is no longer available.'],
  [/权限请求不存在|已经失效或不属于当前用户/i, () => 'Permission request is missing or expired.'],
  [/后台未提供所请求的允许方式/i, () => 'The backend agent did not offer the requested permission option.'],
  [/当前后台不支持调整已有工作/i, () => 'The backend agent cannot update running tasks.'],
]

function translateRemainder(text) {
  return String(text || '').trim()
    .replace(/缺少必填配置[：:]?/g, 'missing required config: ')
    .replace(/（/g, ' (')
    .replace(/）/g, ')')
    .replace(/；/g, '; ')
}

export function classifyErrorCode(message) {
  const text = String(message || '')
  if (/ECONNREFUSED|connection refused/i.test(text)) return 'endpoint_unreachable'
  if (/ENOTFOUND|EAI_AGAIN/i.test(text)) return 'dns_failed'
  if (/ETIMEDOUT|timed out|超时/i.test(text)) return 'timeout'
  if (/api key|unauthenticated|permission[_ ]denied|unexpected server response:\s*(?:401|403)\b/i.test(text)) return 'auth_rejected'
  if (/unexpected server response:\s*404\b/i.test(text)) return 'endpoint_not_found'
  if (/resource exhausted|rate limit|quota/i.test(text)) return 'quota_exceeded'
  if (/circuit_open|Circuit open/i.test(text)) return 'circuit_open'
  if (/acp.*exit|backend.*exit|ACP connection closed/i.test(text)) return 'backend_crashed'
  return 'unknown'
}

export function normalizeErrorMessage(raw, { providerLabel = '', url = '' } = {}) {
  const input = String(raw || '').trim()
  if (!input) return 'Unknown assistant error.'

  if (/ECONNREFUSED/i.test(input)) {
    const addrMatch = input.match(/ECONNREFUSED\s+([^\s,)]+)/i)
    const target = addrMatch?.[1] || url || providerLabel || 'realtime endpoint'
    return `Cannot reach ${providerLabel || 'service'} at ${target} (connection refused).`
  }
  if (/unexpected server response:\s*(401|403)\b/i.test(input)) {
    return `${providerLabel || 'Provider'} rejected authentication (${RegExp.$1}). Check your API key or token.`
  }
  if (/unexpected server response:\s*404\b/i.test(input)) {
    return `${providerLabel || 'Service'} endpoint returned 404 Not Found${url ? ` (${url})` : ''}.`
  }

  for (const [pattern, format] of MANDARIN_RULES) {
    const match = pattern.exec(input)
    if (match) return format(match)
  }

  // Strip remaining trailing Chinese punctuation if mixed with English details.
  if (/[\u4e00-\u9fff]/.test(input)) {
    const ascii = input.replace(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (ascii.length >= 8) return ascii
    return providerLabel ? `${providerLabel} error.` : 'Assistant service error.'
  }
  return input
}
