import QtQuick
import QtQuick.Controls
import QtQuick.Effects
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// Minimal zero-slop prompt input: text box + single adaptive send/stop action button only.
Rectangle {
  id: root

  property bool busy: false
  property bool compact: true
  property string text: ""
  property bool slashOpen: false
  property var slashKeyHandler: null
  property url sendIconSource: ""
  property url stopIconSource: ""

  signal submitted(string value)
  signal cancelRequested()
  signal textEdited(string value)

  function clear() {
    promptEdit.text = ""
    root.text = ""
  }

  function setTextAndFocus(value) {
    promptEdit.text = String(value || "")
    promptEdit.cursorPosition = promptEdit.text.length
    promptEdit.forceActiveFocus()
  }

  function focusInput() {
    promptEdit.forceActiveFocus()
  }

  height: Math.max(Style.space(42), Math.min(root.compact ? Style.space(84) : Style.space(128), promptEdit.implicitHeight + Style.space(16)))
  radius: Style.cornerRadius > 0 ? Style.cornerRadius : 10
  color: Commons.Color.popups.background
  border.width: 1
  border.color: promptEdit.activeFocus ? Commons.Color.accent : Util.alpha(Commons.Color.popups.text, 0.16)

  Item {
    anchors.fill: parent
    anchors.margins: Style.space(6)

    Flickable {
      id: inputFlick
      anchors.left: parent.left
      anchors.right: actionButton.left
      anchors.top: parent.top
      anchors.bottom: parent.bottom
      anchors.rightMargin: Style.space(6)
      contentWidth: width
      contentHeight: Math.max(height, promptEdit.implicitHeight)
      clip: true
      boundsBehavior: Flickable.StopAtBounds

      TextEdit {
        id: promptEdit
        width: inputFlick.width
        height: Math.max(inputFlick.height, implicitHeight)
        verticalAlignment: TextEdit.AlignVCenter
        color: Commons.Color.popups.text
        selectionColor: Commons.Color.accent
        selectedTextColor: Commons.Color.background
        font.family: Style.font.family
        font.pixelSize: 13
        wrapMode: TextEdit.Wrap
        selectByMouse: true

        onTextChanged: {
          if (root.text !== text) {
            root.text = text
            root.textEdited(text)
          }
          if (cursorRectangle.y + cursorRectangle.height > inputFlick.contentY + inputFlick.height) {
            inputFlick.contentY = Math.max(0, cursorRectangle.y + cursorRectangle.height - inputFlick.height)
          }
        }

        Keys.onPressed: function(event) {
          if (root.slashOpen && root.slashKeyHandler && root.slashKeyHandler(event)) return
          if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && !(event.modifiers & Qt.ShiftModifier)) {
            event.accepted = true
            var clean = promptEdit.text.trim()
            if (clean.length > 0 && !root.busy) root.submitted(clean)
          }
        }

        Text {
          anchors.fill: parent
          verticalAlignment: Text.AlignVCenter
          text: "Ask Passist or type / for commands..."
          color: Util.alpha(Commons.Color.popups.text, 0.42)
          font.family: Style.font.family
          font.pixelSize: 13
          visible: promptEdit.text.length === 0
        }
      }
    }

    Rectangle {
      id: actionButton
      width: Style.space(28)
      height: Style.space(28)
      anchors.right: parent.right
      anchors.bottom: parent.bottom
      radius: Math.max(6, Math.min(8, root.radius - 2))
      opacity: (root.busy || promptEdit.text.trim().length > 0) ? 1.0 : 0.4
      color: root.busy
        ? Util.alpha(Commons.Color.urgent, actionMouse.containsMouse ? 0.3 : 0.18)
        : (promptEdit.text.trim().length > 0
          ? Util.alpha(Commons.Color.accent, actionMouse.containsMouse ? 0.28 : 0.18)
          : "transparent")

      Image {
        id: actionImg
        anchors.centerIn: parent
        width: 14
        height: 14
        source: root.busy ? root.stopIconSource : root.sendIconSource
        sourceSize.width: 24
        sourceSize.height: 24
        fillMode: Image.PreserveAspectFit
        smooth: true
        visible: false
      }

      MultiEffect {
        anchors.fill: actionImg
        source: actionImg
        colorization: 1.0
        colorizationColor: root.busy ? Commons.Color.urgent : Commons.Color.accent
      }

      MouseArea {
        id: actionMouse
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        enabled: root.busy || promptEdit.text.trim().length > 0
        onClicked: {
          if (root.busy) {
            root.cancelRequested()
          } else {
            var clean = promptEdit.text.trim()
            if (clean.length > 0) root.submitted(clean)
          }
        }
        ToolTip.visible: containsMouse
        ToolTip.text: root.busy ? "Stop generation" : "Send prompt"
        ToolTip.delay: 400
      }
    }
  }
}
