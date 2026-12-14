.pragma library

var LOCAL_MODELS = [
  { id: "gemma4:e2b", label: "gemma4:e2b", detail: "Fast local S2S multimodal model" },
  { id: "lfm3-omni:latest", label: "lfm3-omni:latest", detail: "Local omni speech-to-speech model" }
]

var CLOUD_MODELS = [
  { id: "gemini-2.5-flash-native-audio-preview-12-2025", label: "gemini-2.5-flash-native-audio", detail: "Gemini Live native audio" },
  { id: "gemini-2.0-flash-live-001", label: "gemini-2.0-flash-live-001", detail: "Gemini 2.0 Live" }
]

var AGENTS = [
  { id: "opencode", label: "opencode", detail: "OpenCode ACP coding agent" },
  { id: "codex", label: "codex", detail: "Codex ACP agent" },
  { id: "claude", label: "claude", detail: "Claude Code ACP agent" },
  { id: "hermes", label: "hermes", detail: "Hermes ACP agent" },
  { id: "qwen", label: "qwen", detail: "Qwen Code ACP agent" },
  { id: "llm", label: "llm", detail: "Direct local Ollama LLM backend" },
  { id: "none", label: "none", detail: "Voice/chat without coding backend" }
]

function scoreMatch(query, candidate) {
  var q = String(query || "").trim().toLowerCase()
  var c = String(candidate || "").trim().toLowerCase()
  if (!q) return 100
  if (!c) return 0
  if (c.indexOf(q) === 0) return 500 - (c.length - q.length)

  var words = c.split(/[\s:/_-]+/)
  for (var w = 0; w < words.length; w++) {
    if (words[w].indexOf(q) === 0) return 400 - w * 4 - (c.length - q.length)
  }

  var subIdx = c.indexOf(q)
  if (subIdx > 0) return 300 - subIdx

  var initials = ""
  for (var j = 0; j < words.length; j++) {
    if (words[j].length > 0) initials += words[j].charAt(0)
  }
  if (initials.indexOf(q) === 0) return 200 - initials.length

  var qi = 0
  var lastMatch = -1
  var gapPenalty = 0
  for (var ci = 0; ci < c.length && qi < q.length; ci++) {
    if (c.charAt(ci) === q.charAt(qi)) {
      if (lastMatch >= 0) gapPenalty += (ci - lastMatch - 1)
      lastMatch = ci
      qi++
    }
  }
  if (qi === q.length) return Math.max(10, 100 - gapPenalty)
  return 0
}

function rankItems(items, query, keyFn) {
  var q = String(query || "").trim()
  var scored = []
  for (var i = 0; i < items.length; i++) {
    var item = items[i]
    var text = keyFn ? keyFn(item) : (item.label + " " + (item.detail || "") + " " + (item.id || ""))
    var s = q.length === 0 ? (1000 - i) : scoreMatch(q, text)
    if (s > 0) scored.push({ item: item, score: s })
  }
  scored.sort(function(a, b) { return b.score - a.score })
  var out = []
  for (var k = 0; k < scored.length; k++) out.push(scored[k].item)
  return out
}

function buildCommands(settings, probe) {
  var curProvider = String((settings && (settings.provider || settings.realtimeProvider)) || "speech-to-speech")
  var curModel = String((settings && settings.voiceModel) || "")
  var curAgent = String((settings && (settings.agent || settings.agentBackend)) || "opencode")
  var curMode = String((settings && settings.permissionMode) || "ask-higher-risk")
  var curTools = !(settings && (settings.toolsEnabled === false || settings.desktopToolsEnabled === false))
  var curHud = !!(settings && (settings.voiceHud !== undefined ? settings.voiceHud : settings.voiceHudEnabled))

  var modelMap = Object.create(null)
  var models = []
  function addModel(id, label, detail, provider) {
    if (!id || modelMap[id]) return
    modelMap[id] = true
    models.push({
      id: id,
      label: label || id,
      detail: detail || "",
      checked: curModel === id,
      payload: { provider: provider, voiceModel: id }
    })
  }

  var installed = (probe && probe.ollama && Array.isArray(probe.ollama.models))
    ? probe.ollama.models
    : ((probe && Array.isArray(probe.ollamaModels)) ? probe.ollamaModels : [])
  for (var i = 0; i < installed.length; i++) addModel(installed[i], installed[i], "Installed Ollama model", "speech-to-speech")
  for (var j = 0; j < LOCAL_MODELS.length; j++) addModel(LOCAL_MODELS[j].id, LOCAL_MODELS[j].label, LOCAL_MODELS[j].detail, "speech-to-speech")
  for (var k = 0; k < CLOUD_MODELS.length; k++) addModel(CLOUD_MODELS[k].id, CLOUD_MODELS[k].label, CLOUD_MODELS[k].detail, "google")

  var agentOptions = []
  for (var a = 0; a < AGENTS.length; a++) {
    agentOptions.push({
      id: AGENTS[a].id,
      label: AGENTS[a].label,
      detail: AGENTS[a].detail,
      checked: curAgent === AGENTS[a].id
    })
  }

  return [
    {
      id: "voice",
      label: "/voice",
      detail: "Switch voice engine (" + curProvider + ")",
      keywords: "voice provider gemini s2s local speech",
      options: [
        { id: "speech-to-speech", label: "Local S2S", detail: "Loopback VAD + STT + Ollama + TTS (:8765)", checked: curProvider === "speech-to-speech" },
        { id: "google", label: "Gemini Live", detail: "Google realtime cloud audio", checked: curProvider === "google" }
      ]
    },
    {
      id: "model",
      label: "/model",
      detail: "Select voice model" + (curModel ? " (" + curModel + ")" : ""),
      keywords: "model ollama gemma lfm3 gemini",
      options: models
    },
    {
      id: "agent",
      label: "/agent",
      detail: "Select backend agent (" + curAgent + ")",
      keywords: "agent backend opencode codex claude llm",
      options: agentOptions
    },
    {
      id: "mode",
      label: "/mode",
      detail: "Permission gate (" + curMode + ")",
      keywords: "permission mode ask higher risk yolo approval",
      options: [
        { id: "ask", label: "Ask", detail: "Confirm every client tool & task permission", checked: curMode === "ask" },
        { id: "ask-higher-risk", label: "Ask Higher Risk", detail: "Auto-allow read-only tools, confirm writes & shell", checked: curMode === "ask-higher-risk" },
        { id: "yolo", label: "Yolo", detail: "Auto-allow non-blocked tools", checked: curMode === "yolo" }
      ]
    },
    {
      id: "tools",
      label: "/tools",
      detail: "Desktop tools (" + (curTools ? "on" : "off") + ")",
      keywords: "tools read write shell screenshot",
      options: [
        { id: "on", label: "Enable Desktop Tools", detail: "Allow read_file, write_file, shell, screenshot", checked: curTools },
        { id: "off", label: "Disable Desktop Tools", detail: "Run voice/chat without local tools", checked: !curTools }
      ]
    },
    {
      id: "hud",
      label: "/hud",
      detail: "Corner Voice HUD (" + (curHud ? "on" : "off") + ")",
      keywords: "hud overlay corner indicator",
      options: [
        { id: "on", label: "Show Voice HUD", detail: "Subtle corner overlay while listening/speaking", checked: curHud },
        { id: "off", label: "Hide Voice HUD", detail: "Keep voice status only in the top bar", checked: !curHud }
      ]
    },
    { id: "new", label: "/new", detail: "Start a new conversation", keywords: "new chat reset", options: null },
    { id: "history", label: "/history", detail: "Browse and search saved chats", keywords: "history sessions search", options: null },
    { id: "settings", label: "/settings", detail: "Open Intelligence settings", keywords: "settings config preferences", options: null },
    { id: "doctor", label: "/doctor", detail: "Check local gateway, S2S, Ollama, and audio", keywords: "doctor probe health check", options: null },
    { id: "restart", label: "/restart", detail: "Restart Passist services and reconnect", keywords: "restart reload gateway", options: null },
    { id: "clear", label: "/clear", detail: "Clear messages in the active view", keywords: "clear clean transcript", options: null }
  ]
}

function querySlash(text, selectedCmdId, settings, probe) {
  var raw = String(text || "")
  var trimmedLeft = raw.replace(/^\s+/, "")
  if (trimmedLeft.charAt(0) !== "/" || raw.indexOf("\n") >= 0) {
    return { active: false, stage: 0, commands: [], options: [], activeCommand: null, filter: "" }
  }

  var allCommands = buildCommands(settings, probe)
  var afterSlash = trimmedLeft.slice(1)
  var spaceIdx = afterSlash.indexOf(" ")

  if (selectedCmdId) {
    for (var s = 0; s < allCommands.length; s++) {
      if (allCommands[s].id === selectedCmdId && allCommands[s].options) {
        var optFilter = spaceIdx >= 0 ? afterSlash.slice(spaceIdx + 1) : ""
        return {
          active: true,
          stage: 2,
          activeCommand: allCommands[s],
          filter: optFilter,
          items: rankItems(allCommands[s].options, optFilter, function(o) { return o.label + " " + o.id + " " + o.detail })
        }
      }
    }
  }

  if (spaceIdx > 0) {
    var cmdToken = afterSlash.slice(0, spaceIdx).toLowerCase()
    var rest = afterSlash.slice(spaceIdx + 1)
    for (var c = 0; c < allCommands.length; c++) {
      if (allCommands[c].id === cmdToken && allCommands[c].options) {
        return {
          active: true,
          stage: 2,
          activeCommand: allCommands[c],
          filter: rest,
          items: rankItems(allCommands[c].options, rest, function(o) { return o.label + " " + o.id + " " + o.detail })
        }
      }
    }
  }

  var filtered = rankItems(allCommands, afterSlash, function(cmd) {
    return cmd.id + " " + cmd.label + " " + cmd.detail + " " + cmd.keywords
  })
  return {
    active: true,
    stage: 1,
    activeCommand: null,
    filter: afterSlash,
    items: filtered
  }
}

function buildOptionPatch(cmdId, opt) {
  if (!cmdId || !opt) return null
  if (cmdId === "voice") {
    var isGoogle = opt.id === "google"
    return {
      apply: true,
      changes: {
        geminiLive: isGoogle,
        provider: opt.id,
        voiceModel: isGoogle ? "gemini-3.8-live" : "gemma4:e2b"
      }
    }
  }
  if (cmdId === "model") {
    var prov = opt.payload && opt.payload.provider ? opt.payload.provider : "speech-to-speech"
    return {
      apply: true,
      changes: { geminiLive: prov === "google", provider: prov, voiceModel: opt.id }
    }
  }
  if (cmdId === "agent") return { apply: true, changes: { agent: opt.id } }
  if (cmdId === "mode") return { apply: true, changes: { permissionMode: opt.id } }
  if (cmdId === "tools") return { apply: true, changes: { toolsEnabled: opt.id === "on" } }
  if (cmdId === "hud") return { apply: false, hudEnabled: opt.id === "on" }
  return null
}

function formatDoctorMarkdown(probe) {
  var p = probe || ({})
  var gw = p.gateway || ({})
  var s2s = p.s2s || ({})
  var ollama = p.ollama || ({})
  var audio = p.audio || ({})
  var speech = p.speech || ({})
  var agentsMap = p.agents || ({})
  var installedAgents = []
  var agentKeys = Object.keys(agentsMap)
  for (var i = 0; i < agentKeys.length; i++) {
    if (agentsMap[agentKeys[i]] && agentsMap[agentKeys[i]].installed) installedAgents.push(agentKeys[i])
  }
  var models = Array.isArray(ollama.models) ? ollama.models : []
  var audioStatus = audio.pipewire ? (audio.aecSupported ? "ready (WebRTC AEC)" : "ready") : "missing pw-record/pw-play"
  var speechStatus = (speech.ptts ? "ptts ready" : "ptts missing")
    + (speech.whisperServer || speech.whisperCli ? ", whisper ready" : "")
  return [
    "**Local Diagnostics**",
    "- Gateway (:3101): " + (gw.reachable ? "online" : "offline"),
    "- Local S2S (:8765): " + (s2s.reachable ? "listening" : "offline"),
    "- Ollama: " + (ollama.reachable ? (models.join(", ") || "running (no models)") : "offline"),
    "- PipeWire audio: " + audioStatus,
    "- Speech tools: " + speechStatus,
    "- Backends: " + (installedAgents.length ? installedAgents.join(", ") : "none detected")
  ].join("\n")
}

