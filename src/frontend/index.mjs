// Frontend layer: UI transport (JSON lines), audio gating and the panel data adapter.
export { createBridge } from './bridge.mjs'
export { createUiAdapter } from './ui-adapter.mjs'
export { createEventTrace } from './event-trace.mjs'
export { resolveAudioPython, venvPython } from './audio-python.mjs'
export { createSupervisedAudio, startPipeWireVoiceIO } from './audio-pipewire.mjs'
