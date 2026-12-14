// Lightweight adaptive energy + speech-hangover VAD for 16 kHz mono PCM16 frames.
import { pcmRms } from './audio-codec.mjs'

export function createVad({
  sampleRate = 16000,
  speechThreshold = 0.014,
  minSpeechMs = 96,
  silenceMs = 600,
  maxUtteranceMs = 15_000,
  onSpeechStart = () => {},
  onSpeechEnd = () => {},
} = {}) {
  let speaking = false
  let speechMs = 0
  let silentMs = 0
  let activeMs = 0
  let noiseFloor = 0.004
  const preRoll = []
  const utterance = []

  const reset = () => {
    speaking = false
    speechMs = 0
    silentMs = 0
    activeMs = 0
    utterance.length = 0
    preRoll.length = 0
  }

  const push = pcmBuffer => {
    if (!pcmBuffer?.length) return
    const frameMs = (pcmBuffer.length / 2 / sampleRate) * 1000
    const rms = pcmRms(pcmBuffer)

    if (!speaking) {
      noiseFloor = rms < noiseFloor ? rms : noiseFloor * 0.995 + rms * 0.005
      preRoll.push(pcmBuffer)
      if (preRoll.length > 5) preRoll.shift()

      const threshold = Math.max(speechThreshold, noiseFloor * 3.0)
      if (rms >= threshold) {
        speechMs += frameMs
        if (speechMs >= minSpeechMs) {
          speaking = true
          activeMs = speechMs
          silentMs = 0
          utterance.push(...preRoll)
          preRoll.length = 0
          onSpeechStart()
        }
      } else {
        speechMs = 0
      }
      return
    }

    utterance.push(pcmBuffer)
    activeMs += frameMs
    const threshold = Math.max(speechThreshold * 0.75, noiseFloor * 2.4)
    if (rms >= threshold) {
      silentMs = 0
    } else {
      silentMs += frameMs
    }

    if (silentMs >= silenceMs || activeMs >= maxUtteranceMs) {
      const audio = Buffer.concat(utterance)
      const durationMs = activeMs
      reset()
      onSpeechEnd({ pcm: audio, durationMs })
    }
  }

  const flush = () => {
    if (!speaking || !utterance.length) return null
    const audio = Buffer.concat(utterance)
    const durationMs = activeMs
    reset()
    onSpeechEnd({ pcm: audio, durationMs })
    return audio
  }

  return { push, flush, reset, isSpeaking: () => speaking }
}
