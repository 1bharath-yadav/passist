// PCM16 <-> WAV conversion and linear mono resampling for passist-s2s.

export function pcmRms(pcmBuffer) {
  const samples = Math.floor(pcmBuffer.length / 2)
  if (samples === 0) return 0
  let sumSq = 0
  for (let i = 0; i < samples; i += 1) {
    const s = pcmBuffer.readInt16LE(i * 2)
    sumSq += s * s
  }
  return Math.sqrt(sumSq / samples) / 32768
}

/** Wraps mono 16-bit PCM into a standard RIFF WAVE buffer. */
export function encodeWav(pcmBuffer, sampleRate = 16000, channels = 1) {
  const dataBytes = pcmBuffer.length
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + dataBytes, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16) // PCM fmt chunk size
  header.writeUInt16LE(1, 20) // PCM format
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * channels * 2, 28)
  header.writeUInt16LE(channels * 2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(dataBytes, 40)
  return Buffer.concat([header, pcmBuffer])
}

/** Extracts raw PCM16 mono samples and sampleRate from a RIFF WAVE buffer. */
export function decodeWav(wavBuffer) {
  if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length < 44 || wavBuffer.toString('ascii', 0, 4) !== 'RIFF') {
    throw new Error('Invalid WAV buffer')
  }
  let offset = 12
  let sampleRate = 24000
  let channels = 1
  let bitsPerSample = 16
  let audioFormat = 1
  let pcm = null

  while (offset + 8 <= wavBuffer.length) {
    const id = wavBuffer.toString('ascii', offset, offset + 4)
    const size = wavBuffer.readUInt32LE(offset + 4)
    const bodyStart = offset + 8
    const bodyEnd = Math.min(wavBuffer.length, bodyStart + size)
    if (id === 'fmt ' && size >= 16) {
      audioFormat = wavBuffer.readUInt16LE(bodyStart)
      channels = wavBuffer.readUInt16LE(bodyStart + 2)
      sampleRate = wavBuffer.readUInt32LE(bodyStart + 4)
      bitsPerSample = wavBuffer.readUInt16LE(bodyStart + 14)
    } else if (id === 'data') {
      pcm = wavBuffer.subarray(bodyStart, bodyEnd)
      break
    }
    offset = bodyStart + size + (size % 2)
  }

  if (!pcm || audioFormat !== 1 || bitsPerSample !== 16) {
    throw new Error(`Unsupported WAV format (format=${audioFormat}, bits=${bitsPerSample})`)
  }
  return { pcm: mixToMono(pcm, channels), sampleRate }
}

export function mixToMono(pcmBuffer, channels = 1) {
  if (channels <= 1) return pcmBuffer
  const frames = Math.floor(pcmBuffer.length / (2 * channels))
  const mono = Buffer.allocUnsafe(frames * 2)
  for (let i = 0; i < frames; i += 1) {
    let sum = 0
    for (let ch = 0; ch < channels; ch += 1) {
      sum += pcmBuffer.readInt16LE((i * channels + ch) * 2)
    }
    mono.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sum / channels))), i * 2)
  }
  return mono
}

export function resamplePcm16Mono(pcmBuffer, fromRate, toRate = 24000) {
  if (!pcmBuffer.length || fromRate === toRate) return pcmBuffer
  const inSamples = Math.floor(pcmBuffer.length / 2)
  if (inSamples === 0) return Buffer.alloc(0)
  const outSamples = Math.max(1, Math.round(inSamples * (toRate / fromRate)))
  const out = Buffer.allocUnsafe(outSamples * 2)
  const ratio = fromRate / toRate
  for (let i = 0; i < outSamples; i += 1) {
    const pos = i * ratio
    const idx = Math.floor(pos)
    const frac = pos - idx
    const s0 = pcmBuffer.readInt16LE(Math.min(idx, inSamples - 1) * 2)
    const s1 = pcmBuffer.readInt16LE(Math.min(idx + 1, inSamples - 1) * 2)
    const sample = Math.max(-32768, Math.min(32767, Math.round(s0 + (s1 - s0) * frac)))
    out.writeInt16LE(sample, i * 2)
  }
  return out
}
