import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons
import qs.Ui

Item {
  id: root

  property bool busy: false
  signal sendRequested(string value)
  signal cancelRequested()
  signal dismissRequested()
  signal widthToggleRequested()

  implicitHeight: Style.space(88)
  Layout.fillWidth: true

  Rectangle {
    anchors.fill: parent
    radius: 12
    color: Util.alpha(Commons.Color.popups.text, 0.05)
    border.width: 1
    border.color: prompt.activeFocus ? Commons.Color.accent : Util.alpha(Commons.Color.popups.text, 0.14)

    TextEdit {
      id: prompt
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.top: parent.top
      anchors.bottom: footerRow.top
      anchors.margins: Style.space(10)
      anchors.bottomMargin: Style.space(3)
      color: Commons.Color.popups.text
      selectionColor: Util.alpha(Commons.Color.accent, 0.35)
      selectedTextColor: Commons.Color.popups.text
      font.family: Style.font.family
      font.pixelSize: 13
      wrapMode: TextEdit.Wrap
      textFormat: TextEdit.PlainText
      clip: true
      focus: false

      Keys.onPressed: function(event) {
        if ((event.modifiers & Qt.ControlModifier) && event.key === Qt.Key_O) {
          root.widthToggleRequested()
          event.accepted = true
        } else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
          if (event.modifiers & Qt.ShiftModifier) {
            insert(cursorPosition, "\n")
          } else {
            if (root.busy) root.cancelRequested()
            else if (text.trim().length > 0) root.sendRequested(text)
            event.accepted = true
          }
        } else if (event.key === Qt.Key_Escape) {
          root.dismissRequested()
          event.accepted = true
        }
      }
    }

    Text {
      anchors.left: prompt.left
      anchors.top: prompt.top
      text: "Message the assistant…"
      color: Util.alpha(Commons.Color.popups.text, 0.45)
      font.family: Style.font.family
      font.pixelSize: 13
      visible: prompt.text.length === 0
    }

    RowLayout {
      id: footerRow
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.bottom: parent.bottom
      anchors.leftMargin: Style.space(10)
      anchors.rightMargin: Style.space(7)
      anchors.bottomMargin: Style.space(6)
      height: Style.space(26)
      spacing: Style.space(6)

      Item {
        Layout.fillWidth: true
      }

      Rectangle {
        Layout.preferredWidth: 34
        Layout.preferredHeight: 34
        radius: 17
        color: root.busy
          ? (stopMouse.containsMouse ? Commons.Color.urgent : Util.alpha(Commons.Color.urgent, 0.85))
          : (sendMouse.containsMouse ? Commons.Color.accent : Util.alpha(Commons.Color.accent, 0.9))
        border.width: root.busy ? 1 : 0
        border.color: root.busy ? Commons.Color.urgent : "transparent"

        Image {
          anchors.centerIn: parent
          visible: !root.busy
          source: Qt.resolvedUrl("../../assets/icons/arrow-up.svg")
          sourceSize.width: 24
          sourceSize.height: 24
          width: 17
          height: 17
          fillMode: Image.PreserveAspectFit
          smooth: true
        }

        Rectangle {
          anchors.centerIn: parent
          visible: root.busy
          width: 10
          height: 10
          radius: 2
          color: "#FFFFFF"
        }

        MouseArea {
          id: sendMouse
          anchors.fill: parent
          hoverEnabled: true
          enabled: !root.busy
          cursorShape: Qt.PointingHandCursor
          onClicked: {
            if (prompt.text.trim().length > 0) root.sendRequested(prompt.text)
          }
          ToolTip.visible: containsMouse && !root.busy
          ToolTip.text: "Send message"
          ToolTip.delay: 450
        }

        MouseArea {
          id: stopMouse
          anchors.fill: parent
          hoverEnabled: true
          enabled: root.busy
          cursorShape: Qt.PointingHandCursor
          onClicked: root.cancelRequested()
          ToolTip.visible: containsMouse && root.busy
          ToolTip.text: "Stop the current response"
          ToolTip.delay: 450
        }
      }
    }
  }

  function clear() {
    prompt.clear()
  }

  function focusInput() {
    prompt.forceActiveFocus()
  }
}
