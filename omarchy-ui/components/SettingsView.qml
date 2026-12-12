import QtQuick
import QtQuick.Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// Settings page. The choices come from the client (what the installed gateway
// actually supports), so nothing here is a hardcoded list:
//   settings = { agent, provider, agents: [{id, label}], providers: [{id, label}] }
Item {
  id: root

  property var settings: ({})
  property bool restartRequired: false
  signal agentSelected(string id)
  signal providerSelected(string id)

  anchors.fill: parent
  clip: true

  readonly property var agents: settings.agents || []
  readonly property var providers: settings.providers || []
  readonly property bool loaded: agents.length > 0 || providers.length > 0

  function agentIcon(id) {
    if (id === "opencode") return Qt.resolvedUrl("../../assets/providers/opencode.svg")
    if (id === "claude") return Qt.resolvedUrl("../../assets/providers/claude.svg")
    return Qt.resolvedUrl("../../assets/robot.svg")
  }

  function providerIcon(id) {
    if (id === "google" || id === "google-live") return Qt.resolvedUrl("../../assets/providers/gemini.svg")
    if (id === "speech-to-speech") return Qt.resolvedUrl("../../assets/providers/ollama.svg")
    return Qt.resolvedUrl("../../assets/robot.svg")
  }

  readonly property real cardWidth: Math.max(Style.space(130), (width - Style.space(7)) / 2)

  Flickable {
    anchors.fill: parent
    contentWidth: width
    contentHeight: content.implicitHeight + Style.space(6)
    clip: true
    boundsBehavior: Flickable.StopAtBounds

    Column {
      id: content
      width: parent.width
      spacing: Style.space(6)

      Text {
        width: parent.width
        visible: !root.loaded
        text: "Loading settings…"
        color: Util.alpha(Commons.Color.popups.text, 0.6)
        font.family: Style.font.family
        font.pixelSize: 11
      }

      Text {
        width: parent.width
        visible: root.loaded
        text: root.restartRequired
          ? "Saved. Restart the Passist gateway to apply your changes."
          : "Changes apply the next time the Passist gateway starts."
        color: root.restartRequired ? Commons.Color.accent : Util.alpha(Commons.Color.popups.text, 0.6)
        font.family: Style.font.family
        font.pixelSize: 11
        wrapMode: Text.Wrap
      }

      Text {
        visible: root.providers.length > 0
        text: "Voice model"
        color: Commons.Color.popups.text
        font.family: Style.font.family
        font.pixelSize: 12
        font.bold: true
      }

      Flow {
        width: parent.width
        spacing: Style.space(7)
        visible: root.providers.length > 0

        Repeater {
          model: root.providers

          delegate: OptionCard {
            required property var modelData
            width: root.cardWidth
            label: String(modelData.label || modelData.id)
            detail: String(modelData.id)
            iconSource: root.providerIcon(String(modelData.id))
            selected: String(root.settings.provider || "") === String(modelData.id)
            onClicked: root.providerSelected(String(modelData.id))
          }
        }
      }

      Text {
        visible: root.agents.length > 0
        topPadding: Style.space(4)
        text: "Backend agent"
        color: Commons.Color.popups.text
        font.family: Style.font.family
        font.pixelSize: 12
        font.bold: true
      }

      Flow {
        width: parent.width
        spacing: Style.space(7)
        visible: root.agents.length > 0

        Repeater {
          model: root.agents

          delegate: OptionCard {
            required property var modelData
            width: root.cardWidth
            label: String(modelData.label || modelData.id)
            detail: String(modelData.id) === "none" ? "No tools, conversation only" : String(modelData.id)
            iconSource: root.agentIcon(String(modelData.id))
            selected: String(root.settings.agent || "") === String(modelData.id)
            onClicked: root.agentSelected(String(modelData.id))
          }
        }
      }
    }

    ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded; width: Style.space(4) }
  }
}
