import QtQuick
import QtQuick.Controls
import qs.Commons
import qs.Commons as Commons
import qs.Ui

Item {
  id: root

  property var items: []
  property color foreground: Commons.Color.popups.text
  signal conversationSelected(string sessionId)

  anchors.fill: parent
  clip: true

  ListView {
    id: sessionsList
    anchors.fill: parent
    spacing: Style.space(7)
    model: root.items
    clip: true
    boundsBehavior: Flickable.StopAtBounds

    delegate: Rectangle {
      required property var modelData
      required property int index
      width: sessionsList.width - Style.space(5)
      height: Math.max(Style.space(62), sessionContent.implicitHeight + Style.space(20))
      radius: 10
      color: sessionMouse.containsMouse ? Util.alpha(Commons.Color.popups.text, 0.08) : Util.alpha(Commons.Color.popups.text, 0.04)
      border.width: 1
      border.color: sessionMouse.containsMouse ? Util.alpha(Commons.Color.popups.text, 0.22) : Util.alpha(Commons.Color.popups.text, 0.12)

      Column {
        id: sessionContent
        anchors.fill: parent
        anchors.margins: Style.space(9)
        spacing: Style.space(3)

        Text {
          width: parent.width
          text: String(modelData.title || "Conversation")
          color: root.foreground
          font.family: Style.font.family
          font.pixelSize: 13
          font.bold: true
          elide: Text.ElideRight
          maximumLineCount: 1
        }

        Text {
          width: parent.width
          text: String(modelData.preview || "No preview available").replace(/\s+/g, " ")
          color: Util.alpha(root.foreground, 0.68)
          font.family: Style.font.family
          font.pixelSize: 11
          elide: Text.ElideRight
          maximumLineCount: 2
          wrapMode: Text.Wrap
        }

        Text {
          width: parent.width
          text: {
            var count = Number(modelData.message_count || 0)
            var date = String(modelData.updated_at || "").replace("T", " ").slice(0, 16)
            return (count === 1 ? "1 turn" : String(count) + " turns") + (date.length ? "  ·  " + date : "")
          }
          color: Util.alpha(root.foreground, 0.48)
          font.family: Style.font.family
          font.pixelSize: 10
          elide: Text.ElideRight
        }
      }

      MouseArea {
        id: sessionMouse
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: root.conversationSelected(String(modelData.session_id || "voice-default"))
      }
    }

    footer: Item {
      width: sessionsList.width
      height: root.items.length === 0 ? Style.space(76) : Style.space(8)

      Column {
        anchors.centerIn: parent
        width: parent.width * 0.92
        spacing: Style.space(5)
        visible: root.items.length === 0

        Text {
          width: parent.width
          text: "No saved conversations yet"
          color: root.foreground
          font.family: Style.font.family
          font.pixelSize: 13
          horizontalAlignment: Text.AlignHCenter
        }

        Text {
          width: parent.width
          text: "New chats appear here automatically."
          color: Util.alpha(root.foreground, 0.6)
          font.family: Style.font.family
          font.pixelSize: 11
          horizontalAlignment: Text.AlignHCenter
        }
      }
    }

    ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded; width: Style.space(4) }
  }
}
