import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui as Ui

// Intelligence settings panel built purely with qs.Ui controls and an anchored Apply & Restart bar.
Item {
  id: root

  property var settings: ({})
  property var envProbe: ({})
  property bool applying: false
  property string statusNote: ""

  signal applyRequested(var changes)

  property bool draftGeminiLive: false
  property string draftVoiceModel: "gemma4:e2b"
  property bool draftDesktopTools: true
  property string draftAgent: "opencode"
  property string draftPermissionMode: "ask-higher-risk"
  property bool draftVoiceHud: false
  property bool dirty: false

  readonly property var voiceModelOptions: {
    var list = []
    var seen = Object.create(null)
    function pushOpt(val, lbl) {
      if (!val || seen[val]) return
      seen[val] = true
      list.push({ value: val, label: lbl || val })
    }
    var catalog = settings && Array.isArray(settings.voiceModels) ? settings.voiceModels : []
    var curProvider = settings && settings.provider ? String(settings.provider) : ""
    if (!draftGeminiLive && curProvider && curProvider !== "google" && curProvider !== "speech-to-speech") {
      for (var c = 0; c < catalog.length; c++) {
        var curItem = catalog[c]
        if (curItem && String(curItem.provider || "") === curProvider) {
          pushOpt(String(curItem.id || ""), String(curItem.label || curItem.id || ""))
        }
      }
    }
    var targetProvider = draftGeminiLive ? "google" : "speech-to-speech"
    for (var i = 0; i < catalog.length; i++) {
      var item = catalog[i]
      if (item && String(item.provider || "") === targetProvider) {
        pushOpt(String(item.id || ""), String(item.label || item.id || ""))
      }
    }
    if (!draftGeminiLive) {
      var installed = envProbe && envProbe.ollama && Array.isArray(envProbe.ollama.models) ? envProbe.ollama.models : []
      for (var j = 0; j < installed.length; j++) pushOpt(installed[j], installed[j] + " (local)")
    }
    return list
  }

  function resolveSubmitProvider() {
    if (draftGeminiLive) return "google"
    var catalog = settings && Array.isArray(settings.voiceModels) ? settings.voiceModels : []
    for (var i = 0; i < catalog.length; i++) {
      if (catalog[i] && String(catalog[i].id || "") === draftVoiceModel && catalog[i].provider) {
        return String(catalog[i].provider)
      }
    }
    var installed = envProbe && envProbe.ollama && Array.isArray(envProbe.ollama.models) ? envProbe.ollama.models : []
    for (var j = 0; j < installed.length; j++) {
      if (String(installed[j] || "") === draftVoiceModel) return "speech-to-speech"
    }
    var curProvider = settings && settings.provider ? String(settings.provider) : ""
    if (curProvider && curProvider !== "google") return curProvider
    return "speech-to-speech"
  }

  readonly property var agentOptions: {
    var list = settings && Array.isArray(settings.agents) ? settings.agents : []
    return list.map(function(a) { return { value: String(a.id || ""), label: String(a.label || a.id || "") } })
  }

  readonly property var permissionOptions: {
    var list = settings && Array.isArray(settings.permissionModes) ? settings.permissionModes : []
    return list.map(function(p) {
      return { value: String(p.id || ""), label: String(p.label || p.id || ""), tooltip: String(p.description || "") }
    })
  }

  onSettingsChanged: syncDraft()
  Component.onCompleted: syncDraft()

  function syncDraft() {
    if (!settings) return
    draftGeminiLive = settings.geminiLive !== undefined
      ? !!settings.geminiLive
      : (String(settings.provider || "") === "google")
    var savedModel = String(settings.voiceModel || "")
    draftVoiceModel = savedModel.length > 0
      ? savedModel
      : (voiceModelOptions.length > 0 ? voiceModelOptions[0].value : "")
    draftDesktopTools = settings.toolsEnabled !== undefined ? !!settings.toolsEnabled : true
    draftAgent = String(settings.agent || "opencode")
    draftPermissionMode = String(settings.permissionMode || "ask-higher-risk")
    draftVoiceHud = !!settings.voiceHud
    dirty = false
  }

  Flickable {
    id: scroll
    anchors.top: parent.top
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.bottom: footerBar.top
    anchors.bottomMargin: Style.space(8)
    contentWidth: width
    contentHeight: formCol.implicitHeight + Style.space(6)
    clip: true
    boundsBehavior: Flickable.StopAtBounds

    Column {
      id: formCol
      width: scroll.width
      spacing: Style.space(10)

      Row {
        width: parent.width
        spacing: Style.space(8)

        Column {
          width: parent.width - geminiToggle.width - Style.space(8)
          anchors.verticalCenter: parent.verticalCenter

          Text {
            text: "Gemini Live"
            color: Commons.Color.popups.text
            font.family: Style.font.family
            font.pixelSize: 12
            font.bold: true
          }
          Text {
            text: root.draftGeminiLive ? "Cloud audio (Google Realtime API)" : "Local S2S (VAD + STT + Ollama + TTS)"
            color: Util.alpha(Commons.Color.popups.text, 0.58)
            font.family: Style.font.family
            font.pixelSize: 10
          }
        }

        Ui.ToggleSwitch {
          id: geminiToggle
          anchors.verticalCenter: parent.verticalCenter
          checked: root.draftGeminiLive
          foreground: Commons.Color.popups.text
          accent: Commons.Color.accent
          onToggled: {
            root.draftGeminiLive = !root.draftGeminiLive
            root.draftVoiceModel = root.voiceModelOptions.length > 0 ? root.voiceModelOptions[0].value : ""
            root.dirty = true
          }
        }
      }

      Ui.SearchableDropdown {
        width: parent.width
        label: "Voice model"
        showLabel: true
        value: root.draftVoiceModel
        options: root.voiceModelOptions
        placeholderText: "Filter models..."
        foreground: Commons.Color.popups.text
        background: Commons.Color.popups.background
        popupBorder: Util.alpha(Commons.Color.popups.text, 0.16)
        accent: Commons.Color.accent
        onChanged: function(val) {
          root.draftVoiceModel = String(val || "")
          root.dirty = true
        }
      }

      Row {
        width: parent.width
        spacing: Style.space(8)

        Column {
          width: parent.width - toolsToggle.width - Style.space(8)
          anchors.verticalCenter: parent.verticalCenter

          Text {
            text: "Desktop tools"
            color: Commons.Color.popups.text
            font.family: Style.font.family
            font.pixelSize: 12
            font.bold: true
          }
          Text {
            text: "Allow read_file, write_file, shell, and screenshot"
            color: Util.alpha(Commons.Color.popups.text, 0.58)
            font.family: Style.font.family
            font.pixelSize: 10
          }
        }

        Ui.ToggleSwitch {
          id: toolsToggle
          anchors.verticalCenter: parent.verticalCenter
          checked: root.draftDesktopTools
          foreground: Commons.Color.popups.text
          accent: Commons.Color.accent
          onToggled: {
            root.draftDesktopTools = !root.draftDesktopTools
            root.dirty = true
          }
        }
      }

      Ui.Dropdown {
        width: parent.width
        label: "Backend agent"
        showLabel: true
        value: root.draftAgent
        options: root.agentOptions
        foreground: Commons.Color.popups.text
        background: Commons.Color.popups.background
        popupBorder: Util.alpha(Commons.Color.popups.text, 0.16)
        accent: Commons.Color.accent
        onChanged: function(val) {
          root.draftAgent = String(val || "opencode")
          root.dirty = true
        }
      }

      Column {
        width: parent.width
        spacing: Style.space(4)

        Text {
          text: "Permissions"
          color: Commons.Color.popups.text
          font.family: Style.font.family
          font.pixelSize: 12
          font.bold: true
        }

        Ui.ButtonGroup {
          width: parent.width
          value: root.draftPermissionMode
          options: root.permissionOptions
          foreground: Commons.Color.popups.text
          background: Commons.Color.popups.background
          accent: Commons.Color.accent
          onChanged: function(val) {
            root.draftPermissionMode = String(val || "ask-higher-risk")
            root.dirty = true
          }
        }
      }

      Row {
        width: parent.width
        spacing: Style.space(8)

        Column {
          width: parent.width - hudToggle.width - Style.space(8)
          anchors.verticalCenter: parent.verticalCenter

          Text {
            text: "Voice HUD overlay"
            color: Commons.Color.popups.text
            font.family: Style.font.family
            font.pixelSize: 12
            font.bold: true
          }
          Text {
            text: "Show subtle click-through indicator in corner while voice is active"
            color: Util.alpha(Commons.Color.popups.text, 0.58)
            font.family: Style.font.family
            font.pixelSize: 10
            elide: Text.ElideRight
          }
        }

        Ui.ToggleSwitch {
          id: hudToggle
          anchors.verticalCenter: parent.verticalCenter
          checked: root.draftVoiceHud
          foreground: Commons.Color.popups.text
          accent: Commons.Color.accent
          onToggled: {
            root.draftVoiceHud = !root.draftVoiceHud
            root.dirty = true
          }
        }
      }
    }
  }

  Row {
    id: footerBar
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.bottom: parent.bottom
    height: applyBtn.height
    spacing: Style.space(8)

    Text {
      width: Math.max(40, parent.width - applyBtn.width - Style.space(8))
      anchors.verticalCenter: parent.verticalCenter
      text: root.statusNote.length > 0
        ? root.statusNote
        : (root.dirty ? "Changes ready to apply" : (!root.draftGeminiLive && envProbe && envProbe.s2s && envProbe.s2s.reachable === false ? "Tip: run passist-ctl doctor" : ""))
      color: Util.alpha(Commons.Color.popups.text, root.dirty ? 0.85 : 0.56)
      font.family: Style.font.family
      font.pixelSize: 11
      elide: Text.ElideRight
    }

    Ui.Button {
      id: applyBtn
      text: root.applying ? "Applying..." : "Apply & Restart"
      active: root.dirty
      enabled: !root.applying
      foreground: Commons.Color.popups.text
      background: Commons.Color.popups.background
      accent: Commons.Color.accent
      onClicked: {
        var nextProvider = root.resolveSubmitProvider()
        root.applyRequested({
          geminiLive: nextProvider === "google",
          provider: nextProvider,
          voiceModel: root.draftVoiceModel,
          toolsEnabled: root.draftDesktopTools,
          agent: root.draftAgent,
          permissionMode: root.draftPermissionMode,
          voiceHud: root.draftVoiceHud
        })
      }
    }
  }
}
