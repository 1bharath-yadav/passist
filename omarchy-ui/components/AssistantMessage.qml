import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtQuick.Effects
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Markdown.js" as Markdown

Item {
  id: root

  property string text: ""
  property string route: ""
  property string model: ""
  property var toolCalls: []
  property color foreground: Commons.Color.popups.text
  property color muted: Util.alpha(Commons.Color.popups.text, 0.65)

  readonly property url routeIcon: iconForRoute(route)
  readonly property url modelIcon: iconForModel(model)
  readonly property bool showModelIcon: modelIcon.toString().length > 0
    && modelIcon.toString() !== routeIcon.toString()
  readonly property string attribution: [route, model]
    .filter(function(value) { return String(value || "").length > 0 })
    .join(" · ")

  width: parent ? parent.width : implicitWidth
  implicitHeight: messageColumn.implicitHeight

  function iconForRoute(value) {
    var name = String(value || "").toLowerCase()
    if (name.indexOf("opencode") >= 0) return Qt.resolvedUrl("../../assets/providers/opencode.svg")
    if (name.indexOf("claude") >= 0 || name.indexOf("anthropic") >= 0)
      return Qt.resolvedUrl("../../assets/providers/claude.svg")
    if (name.indexOf("ollama") >= 0 || name.indexOf("local_private") >= 0 || name === "local")
      return Qt.resolvedUrl("../../assets/providers/ollama.svg")
    if (name.indexOf("gemini") >= 0 || name.indexOf("google") >= 0)
      return Qt.resolvedUrl("../../assets/providers/gemini.svg")
    return ""
  }

  function iconForModel(value) {
    var name = String(value || "").toLowerCase()
    if (name.indexOf("claude") >= 0 || name.indexOf("anthropic") >= 0)
      return Qt.resolvedUrl("../../assets/providers/claude.svg")
    if (name.indexOf("gemini") >= 0 || name.indexOf("google") >= 0)
      return Qt.resolvedUrl("../../assets/providers/gemini.svg")
    if (name.indexOf("ollama/") === 0 || name.indexOf("gemma4:") === 0)
      return Qt.resolvedUrl("../../assets/providers/ollama.svg")
    return ""
  }

  Column {
    id: messageColumn
    width: parent.width
    spacing: Style.space(6)

    Repeater {
      model: root.toolCalls || []
      ToolCallCard {
        width: messageColumn.width
        toolCall: modelData
      }
    }

    Text {
      width: parent.width
      text: Markdown.renderMarkdown(Markdown.cleanAssistantText(root.text))
      color: root.foreground
      font.family: Style.font.family
      font.pixelSize: 13
      wrapMode: Text.Wrap
      textFormat: Text.RichText
      onLinkActivated: function(link) {
        if (/^(https?:\/\/|mailto:)/i.test(String(link || "")))
          Qt.openUrlExternally(link)
      }
    }

    RowLayout {
      width: parent.width
      height: 22
      spacing: Style.space(5)
      visible: root.attribution.length > 0

      Item {
        id: brandIconContainer
        Layout.alignment: Qt.AlignVCenter
        Layout.preferredWidth: brandIcons.implicitWidth
        Layout.preferredHeight: 18
        implicitWidth: brandIcons.implicitWidth
        implicitHeight: 18
        visible: root.attribution.length > 0

        Row {
          id: brandIcons
          anchors.left: parent.left
          anchors.verticalCenter: parent.verticalCenter
          spacing: 4
          height: 18

          Image {
            visible: root.routeIcon.toString().length > 0
            source: root.routeIcon
            sourceSize.width: 24
            sourceSize.height: 24
            width: 15
            height: 15
            y: 1
            fillMode: Image.PreserveAspectFit
            smooth: true
          }

          Image {
            visible: root.showModelIcon
            source: root.modelIcon
            sourceSize.width: 24
            sourceSize.height: 24
            width: 15
            height: 15
            y: 1
            fillMode: Image.PreserveAspectFit
            smooth: true
          }
        }

        MouseArea {
          anchors.fill: parent
          hoverEnabled: true
          acceptedButtons: Qt.NoButton
          ToolTip.visible: containsMouse && root.attribution.length > 0
          ToolTip.text: root.attribution
          ToolTip.delay: 450
        }
      }

      Item { Layout.fillWidth: true }

      Rectangle {
        Layout.preferredWidth: 25
        Layout.preferredHeight: 23
        radius: 7
        color: copyMouse.containsMouse ? Util.alpha(Commons.Color.popups.text, 0.1) : "transparent"

        Image {
          id: copyIconImg
          anchors.centerIn: parent
          source: Qt.resolvedUrl("../../assets/icons/copy.svg")
          sourceSize.width: 24
          sourceSize.height: 24
          width: 13
          height: 13
          fillMode: Image.PreserveAspectFit
          visible: false
        }

        MultiEffect {
          anchors.fill: copyIconImg
          source: copyIconImg
          colorization: 1.0
          colorizationColor: Commons.Color.popups.text
          opacity: copyMouse.containsMouse ? 1.0 : 0.65
        }

        MouseArea {
          id: copyMouse
          anchors.fill: parent
          hoverEnabled: true
          cursorShape: Qt.PointingHandCursor
          onClicked: Quickshell.clipboardText = Markdown.cleanAssistantText(root.text)
          ToolTip.visible: containsMouse
          ToolTip.text: "Copy response"
          ToolTip.delay: 450
        }
      }
    }
  }
}
