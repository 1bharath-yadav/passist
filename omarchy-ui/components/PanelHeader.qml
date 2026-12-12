import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// Title row of the assistant window: face, current page name and page actions.
RowLayout {
  id: root

  property string viewMode: "chat"       // "chat" | "sessions" | "settings"
  property bool busy: false

  signal newConversation()
  signal historyToggled()
  signal settingsToggled()
  signal closeRequested()

  spacing: Style.space(5)

  RobotFace {
    Layout.preferredWidth: Style.space(24)
    Layout.preferredHeight: Style.space(18)
    stateMode: root.busy ? "active" : "idle"
  }

  Text {
    Layout.fillWidth: true
    text: root.viewMode === "sessions" ? "History"
      : (root.viewMode === "settings" ? "Settings" : "Assistant")
    color: Commons.Color.popups.text
    font.family: Style.font.family
    font.pixelSize: 14
    font.bold: true
    elide: Text.ElideRight
  }

  ActionButton {
    iconSource: Qt.resolvedUrl("../../assets/icons/plus.svg")
    tooltip: "New conversation (Ctrl+N)"
    onClicked: root.newConversation()
  }

  ActionButton {
    iconSource: Qt.resolvedUrl("../../assets/icons/history.svg")
    tooltip: "Conversation history (Ctrl+H)"
    active: root.viewMode === "sessions"
    onClicked: root.historyToggled()
  }

  ActionButton {
    iconSource: Qt.resolvedUrl("../../assets/icons/settings.svg")
    tooltip: "Settings (Ctrl+,)"
    active: root.viewMode === "settings"
    onClicked: root.settingsToggled()
  }

  ActionButton {
    iconSource: Qt.resolvedUrl("../../assets/icons/close.svg")
    tooltip: "Close assistant (Ctrl+W / Esc)"
    danger: true
    onClicked: root.closeRequested()
  }
}
