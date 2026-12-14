import QtQuick
import QtQuick.Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui

Item {
  id: root

  property var items: []
  property string activeSessionId: ""
  property color foreground: Commons.Color.popups.text

  signal conversationSelected(string sessionId)
  signal searchChanged(string query)

  Timer {
    id: searchDebounce
    interval: 160
    onTriggered: root.searchChanged(searchField.text)
  }

  Rectangle {
    id: searchBox
    anchors.top: parent.top
    anchors.left: parent.left
    anchors.right: parent.right
    height: Style.space(32)
    radius: Style.cornerRadius > 0 ? Math.min(Style.cornerRadius, 8) : 8
    color: Util.alpha(root.foreground, 0.05)
    border.width: 1
    border.color: searchField.activeFocus ? Commons.Color.accent : Util.alpha(root.foreground, 0.12)

    TextInput {
      id: searchField
      anchors.fill: parent
      anchors.leftMargin: Style.space(8)
      anchors.rightMargin: Style.space(8)
      verticalAlignment: TextInput.AlignVCenter
      color: root.foreground
      font.family: Style.font.family
      font.pixelSize: 12
      selectByMouse: true
      onTextChanged: searchDebounce.restart()

      Text {
        anchors.fill: parent
        verticalAlignment: Text.AlignVCenter
        text: "Search conversations..."
        color: Util.alpha(root.foreground, 0.44)
        font.family: Style.font.family
        font.pixelSize: 12
        visible: searchField.text.length === 0
      }
    }
  }

  Flickable {
    anchors.top: searchBox.bottom
    anchors.topMargin: Style.space(8)
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.bottom: parent.bottom
    contentWidth: width
    contentHeight: rowsCol.implicitHeight
    clip: true
    boundsBehavior: Flickable.StopAtBounds

    Column {
      id: rowsCol
      width: parent.width
      spacing: Style.space(6)

      Text {
        visible: !root.items || root.items.length === 0
        width: parent.width
        topPadding: Style.space(18)
        horizontalAlignment: Text.AlignHCenter
        text: searchField.text.trim().length > 0 ? "No matching sessions" : "No saved conversations yet"
        color: Util.alpha(root.foreground, 0.52)
        font.family: Style.font.family
        font.pixelSize: 12
      }

      Repeater {
        model: root.items || []

        delegate: Rectangle {
          required property var modelData
          required property int index

          readonly property bool isCurrent: String(modelData.session_id || "") === root.activeSessionId

          width: rowsCol.width
          height: Style.space(42)
          radius: Style.cornerRadius > 0 ? Math.min(Style.cornerRadius, 8) : 8
          color: isCurrent
            ? Util.alpha(Commons.Color.accent, 0.14)
            : (rowMouse.containsMouse ? Util.alpha(root.foreground, 0.08) : Util.alpha(root.foreground, 0.04))
          border.width: 1
          border.color: isCurrent ? Commons.Color.accent : Util.alpha(root.foreground, 0.1)

          Column {
            anchors.fill: parent
            anchors.margins: Style.space(7)
            spacing: 2

            Text {
              width: parent.width
              text: String(modelData.title || modelData.session_id || "Conversation")
              color: root.foreground
              font.family: Style.font.family
              font.pixelSize: 12
              font.bold: isCurrent
              elide: Text.ElideRight
            }

            Text {
              width: parent.width
              text: String(modelData.message_count || 0) + " turns"
              color: Util.alpha(root.foreground, 0.56)
              font.family: Style.font.family
              font.pixelSize: 10
            }
          }

          MouseArea {
            id: rowMouse
            anchors.fill: parent
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: root.conversationSelected(String(modelData.session_id || ""))
          }
        }
      }
    }
  }
}
