import QtQuick
import QtQuick.Effects
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// Compact single-line expandable tool-call card (no pulsing dots or tier pills).
Rectangle {
  id: root

  property var toolCall: ({})
  readonly property string toolId: String(toolCall.id || "")
  readonly property string toolName: String(toolCall.name || "tool")
  readonly property string status: String(toolCall.status || "completed")
  readonly property var toolArgs: toolCall.args || ({})
  readonly property var toolResult: toolCall.result || null
  readonly property int durationMs: Number(toolCall.duration_ms || 0)
  property bool expanded: false

  readonly property bool isRunning: status === "running"
  readonly property bool isFailed: status === "failed"
  readonly property color accentColor: isFailed
    ? Commons.Color.urgent
    : (isRunning ? Commons.Color.warning : Commons.Color.accent)

  readonly property string targetSummary: {
    if (toolArgs.command) return String(toolArgs.command)
    if (toolArgs.path) return String(toolArgs.path)
    if (toolArgs.task) return String(toolArgs.task)
    if (toolArgs.query) return String(toolArgs.query)
    if (toolArgs.text) return String(toolArgs.text)
    if (toolArgs.pattern) return String(toolArgs.pattern)
    return ""
  }

  readonly property string outputPreview: {
    if (!toolResult) return ""
    var txt = typeof toolResult === "string"
      ? toolResult
      : String(toolResult.stdout || toolResult.output || toolResult.content || toolResult.error || JSON.stringify(toolResult))
    return txt.trim().slice(0, 1200)
  }

  width: parent ? parent.width : implicitWidth
  implicitHeight: contentCol.implicitHeight + Style.space(12)
  radius: Style.cornerRadius > 0 ? Math.min(Style.cornerRadius, 10) : 8
  color: Util.alpha(Commons.Color.popups.text, 0.04)
  border.width: 1
  border.color: isFailed ? Util.alpha(Commons.Color.urgent, 0.35) : Util.alpha(Commons.Color.popups.text, 0.1)

  Column {
    id: contentCol
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.top: parent.top
    anchors.margins: Style.space(6)
    spacing: Style.space(6)

    Item {
      width: parent.width
      height: Style.space(22)

      Row {
        anchors.left: parent.left
        anchors.right: chevronWrap.left
        anchors.verticalCenter: parent.verticalCenter
        anchors.rightMargin: Style.space(6)
        spacing: Style.space(6)

        Image {
          id: toolIcon
          width: 13
          height: 13
          anchors.verticalCenter: parent.verticalCenter
          source: Qt.resolvedUrl("../../assets/icons/tool.svg")
          sourceSize.width: 20
          sourceSize.height: 20
          fillMode: Image.PreserveAspectFit
          smooth: true
          visible: false
        }

        MultiEffect {
          width: 13
          height: 13
          anchors.verticalCenter: parent.verticalCenter
          source: toolIcon
          colorization: 1.0
          colorizationColor: root.accentColor
        }

        Text {
          anchors.verticalCenter: parent.verticalCenter
          text: root.toolName
          color: Commons.Color.popups.text
          font.family: Style.font.family
          font.pixelSize: 12
          font.bold: true
        }

        Text {
          visible: root.targetSummary.length > 0
          width: Math.max(20, parent.width - Style.space(115))
          anchors.verticalCenter: parent.verticalCenter
          text: root.targetSummary
          color: Util.alpha(Commons.Color.popups.text, 0.6)
          font.family: Style.font.family
          font.pixelSize: 11
          elide: Text.ElideRight
        }
      }

      Row {
        id: chevronWrap
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        spacing: Style.space(6)

        Text {
          anchors.verticalCenter: parent.verticalCenter
          text: root.isFailed ? "failed" : (root.isRunning ? "running" : (root.durationMs > 0 ? root.durationMs + "ms" : "done"))
          color: root.accentColor
          font.family: Style.font.family
          font.pixelSize: 10
        }

        Image {
          id: chevImg
          visible: root.outputPreview.length > 0
          width: 12
          height: 12
          anchors.verticalCenter: parent.verticalCenter
          source: Qt.resolvedUrl(root.expanded ? "../../assets/icons/chevron-up.svg" : "../../assets/icons/chevron-down.svg")
          sourceSize.width: 18
          sourceSize.height: 18
          fillMode: Image.PreserveAspectFit
          opacity: 0.65
        }
      }

      MouseArea {
        anchors.fill: parent
        cursorShape: root.outputPreview.length > 0 ? Qt.PointingHandCursor : Qt.ArrowCursor
        enabled: root.outputPreview.length > 0
        onClicked: root.expanded = !root.expanded
      }
    }

    Rectangle {
      visible: root.expanded && root.outputPreview.length > 0
      width: parent.width
      height: visible ? outputTxt.implicitHeight + Style.space(10) : 0
      radius: 6
      color: Util.alpha(Commons.Color.background, 0.45)

      Text {
        id: outputTxt
        anchors.fill: parent
        anchors.margins: Style.space(5)
        text: root.outputPreview
        color: Util.alpha(Commons.Color.popups.text, 0.82)
        font.family: Style.font.monoFamily || Style.font.family
        font.pixelSize: 11
        wrapMode: Text.WrapAnywhere
        textFormat: Text.PlainText
      }
    }
  }
}
