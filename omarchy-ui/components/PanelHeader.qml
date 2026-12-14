import QtQuick
import qs.Commons
import qs.Commons as Commons

// Clean top panel bar: title + New / History / Settings / Close only (no Glint button).
Item {
  id: root

  property string viewMode: "chat"       // "chat" | "sessions" | "settings"
  property bool busy: false
  property string subtitle: ""

  signal newConversation()
  signal historyToggled()
  signal settingsToggled()
  signal closeRequested()

  height: Style.space(34)

  Row {
    anchors.left: parent.left
    anchors.right: actionRow.left
    anchors.verticalCenter: parent.verticalCenter
    anchors.rightMargin: Style.space(8)
    spacing: Style.space(6)

    Text {
      anchors.verticalCenter: parent.verticalCenter
      text: root.viewMode === "settings" ? "Intelligence" : (root.viewMode === "sessions" ? "Conversations" : "Passist")
      color: Commons.Color.popups.text
      font.family: Style.font.family
      font.pixelSize: 13
      font.bold: true
    }

    Text {
      visible: root.subtitle.length > 0 && root.viewMode === "chat"
      width: Math.max(0, parent.width - Style.space(68))
      anchors.verticalCenter: parent.verticalCenter
      text: root.subtitle
      color: Util.alpha(Commons.Color.popups.text, 0.56)
      font.family: Style.font.family
      font.pixelSize: 11
      elide: Text.ElideRight
    }
  }

  Row {
    id: actionRow
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    spacing: Style.space(4)

    ActionButton {
      iconSource: Qt.resolvedUrl("../../assets/icons/plus.svg")
      tooltip: "New chat"
      enabled: !root.busy
      onClicked: root.newConversation()
    }

    ActionButton {
      iconSource: Qt.resolvedUrl("../../assets/icons/history.svg")
      tooltip: "History"
      active: root.viewMode === "sessions"
      onClicked: root.historyToggled()
    }

    ActionButton {
      iconSource: Qt.resolvedUrl("../../assets/icons/settings.svg")
      tooltip: "Intelligence settings"
      active: root.viewMode === "settings"
      onClicked: root.settingsToggled()
    }

    ActionButton {
      iconSource: Qt.resolvedUrl("../../assets/icons/close.svg")
      tooltip: "Close panel"
      danger: true
      onClicked: root.closeRequested()
    }
  }
}
