// Sentence-boundary streaming chunker for low-latency TTS synthesis.
// Strips fenced code blocks, Markdown formatting, and raw URLs so spoken output stays crisp.

export function sanitizeSpokenText(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '')
    .replace(/(^|\s)[#>*_~]+|[*_~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export class SentenceChunker {
  constructor({ minChars = 24, maxChars = 220 } = {}) {
    this.minChars = minChars
    this.maxChars = maxChars
    this.buffer = ''
    this.inFence = false
  }

  push(delta) {
    this.buffer += String(delta || '')
    const chunks = []
    while (true) {
      const fenceStart = this.buffer.indexOf('```')
      if (this.inFence) {
        if (fenceStart < 0) {
          this.buffer = ''
          break
        }
        this.buffer = this.buffer.slice(fenceStart + 3)
        this.inFence = false
        continue
      }
      if (fenceStart >= 0) {
        const before = sanitizeSpokenText(this.buffer.slice(0, fenceStart))
        if (before) chunks.push(before)
        this.buffer = this.buffer.slice(fenceStart + 3)
        this.inFence = true
        continue
      }

      const boundary = this.#findBoundary(this.buffer)
      if (boundary < 0) break
      const raw = this.buffer.slice(0, boundary + 1)
      this.buffer = this.buffer.slice(boundary + 1)
      const cleaned = sanitizeSpokenText(raw)
      if (cleaned) chunks.push(cleaned)
    }
    return chunks
  }

  flush() {
    if (this.inFence) {
      this.buffer = ''
      this.inFence = false
      return []
    }
    const cleaned = sanitizeSpokenText(this.buffer)
    this.buffer = ''
    return cleaned ? [cleaned] : []
  }

  #findBoundary(text) {
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i]
      if (ch === '\n' && i >= 12) return i
      if ((ch === '.' || ch === '!' || ch === '?') && i >= this.minChars) {
        const next = text[i + 1]
        if (next === undefined || /\s/.test(next)) return i
      }
      if ((ch === ';' || ch === ':') && i >= this.minChars * 2 && /\s/.test(text[i + 1] || '')) {
        return i
      }
    }
    if (text.length >= this.maxChars) {
      const space = text.lastIndexOf(' ', this.maxChars)
      return space > 20 ? space : this.maxChars - 1
    }
    return -1
  }
}
