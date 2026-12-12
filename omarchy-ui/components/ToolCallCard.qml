pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts
import QtQuick.Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui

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

  function formatSummary() {
    if (toolArgs && toolArgs.objective) {
      return String(toolArgs.objective)
    }
    if (toolArgs && toolArgs.instruction) {
      return String(toolArgs.instruction)
    }
    if (toolArgs && toolArgs.task) {
      return String(toolArgs.task)
    }
    if (toolArgs && toolArgs.prompt) {
      return String(toolArgs.prompt)
    }
    if (toolArgs && toolArgs.command) {
      return String(toolArgs.command)
    }
    if (toolArgs && toolArgs.path) {
      return String(toolArgs.path)
    }
    if (toolArgs && toolArgs.name) {
      return String(toolArgs.name)
    }
    return ""
  }

  width: parent ? parent.width : implicitWidth
  implicitHeight: expanded ? headerRow.height + detailsColumn.height + Style.space(12) : headerRow.height + Style.space(8)
  radius: 8
  color: headerMouseArea.containsMouse ? Util.alpha(Commons.Color.popups.text, 0.08) : Util.alpha(Commons.Color.popups.text, 0.04)
  border.width: 1
  border.color: Util.alpha(Commons.Color.popups.text, 0.12)

  Behavior on color { ColorAnimation { duration: 120 } }

  Behavior on implicitHeight {
    NumberAnimation {
      duration: 150
      easing.type: Easing.OutCubic
    }
  }

  Column {
    id: mainColumn
    anchors.fill: parent
    anchors.margins: Style.space(6)
    spacing: Style.space(4)

    Item {
      id: headerRow
      width: parent.width
      height: 24

      RowLayout {
        anchors.fill: parent
        spacing: Style.space(6)

        Rectangle {
          id: statusDot
          width: 8
          height: 8
          radius: 4
          color: root.isRunning ? Commons.Color.accent : (root.isFailed ? Commons.Color.urgent : Commons.Color.accent)

          SequentialAnimation on opacity {
            running: root.isRunning
            loops: Animation.Infinite
            NumberAnimation { from: 1.0; to: 0.2; duration: 600; easing.type: Easing.InOutQuad }
            NumberAnimation { from: 0.2; to: 1.0; duration: 600; easing.type: Easing.InOutQuad }
          }
        }

        Image {
          width: 14
          height: 14
          source: Qt.resolvedUrl("../../assets/icons/tool.svg")
          sourceSize: Qt.size(14, 14)
          opacity: 0.8
        }

        Text {
          text: root.toolName
          color: Commons.Color.popups.text
          font.family: Style.font.family
          font.pixelSize: 11
          font.bold: true
        }

        Text {
          Layout.fillWidth: true
          text: root.formatSummary()
          color: Util.alpha(Commons.Color.popups.text, 0.68)
          font.family: Style.font.family
          font.pixelSize: 11
          elide: Text.ElideRight
        }

        Text {
          visible: root.durationMs > 0
          text: root.durationMs + "ms"
          color: Util.alpha(Commons.Color.popups.text, 0.5)
          font.family: Style.font.family
          font.pixelSize: 10
          opacity: 0.7
        }

        Image {
          width: 12
          height: 12
          source: Qt.resolvedUrl("../../assets/icons/chevron-down.svg")
          sourceSize: Qt.size(12, 12)
          opacity: 0.7
          rotation: root.expanded ? 180 : 0
          Behavior on rotation { NumberAnimation { duration: 150; easing.type: Easing.OutCubic } }
        }
      }

      MouseArea {
        id: headerMouseArea
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: root.expanded = !root.expanded
      }
    }

    Column {
      id: detailsColumn
      width: parent.width
      visible: root.expanded
      spacing: Style.space(6)

      Rectangle {
        width: parent.width
        height: 1
        color: Util.alpha(Commons.Color.popups.text, 0.12)
      }

      Text {
        width: parent.width
        text: "Parameters: " + JSON.stringify(root.toolArgs, null, 2)
        color: Util.alpha(Commons.Color.popups.text, 0.85)
        font.family: Style.font.family
        font.pixelSize: 11
        wrapMode: Text.Wrap
      }

      Text {
        visible: root.toolResult !== null
        width: parent.width
        text: "Result: " + (typeof root.toolResult === "string" ? root.toolResult : JSON.stringify(root.toolResult, null, 2))
        color: root.isFailed ? Commons.Color.urgent : Commons.Color.accent
        font.family: Style.font.family
        font.pixelSize: 11
        wrapMode: Text.Wrap
      }
    }
  }
}
