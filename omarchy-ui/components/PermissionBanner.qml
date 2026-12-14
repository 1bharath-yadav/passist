import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui as Ui

Rectangle {
  id: root

  property var permission: null
  signal responded(string decision)

  readonly property bool highRisk: !!permission && String(permission.risk || "").toLowerCase() === "high"
  readonly property string summaryText: {
    if (!permission) return ""
    return String(permission.summary || permission.command || permission.path || permission.reason || permission.title || permission.tool || "Allow operation?")
  }

  visible: !!permission
  height: visible ? contentCol.implicitHeight + Style.space(16) : 0
  radius: Style.cornerRadius > 0 ? Style.cornerRadius : 8
  color: Util.alpha(highRisk ? Commons.Color.urgent : Commons.Color.warning, 0.12)
  border.width: 1
  border.color: Util.alpha(highRisk ? Commons.Color.urgent : Commons.Color.warning, 0.45)

  Column {
    id: contentCol
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    anchors.margins: Style.space(8)
    spacing: Style.space(6)

    Row {
      width: parent.width
      spacing: Style.space(6)

      Rectangle {
        width: badgeText.implicitWidth + Style.space(10)
        height: Style.space(18)
        anchors.verticalCenter: parent.verticalCenter
        radius: 4
        color: Util.alpha(root.highRisk ? Commons.Color.urgent : Commons.Color.warning, 0.24)

        Text {
          id: badgeText
          anchors.centerIn: parent
          text: root.highRisk ? "High Risk" : "Approval"
          color: root.highRisk ? Commons.Color.urgent : Commons.Color.warning
          font.family: Style.font.family
          font.pixelSize: 10
          font.bold: true
        }
      }

      Text {
        width: Math.max(40, parent.width - badgeText.implicitWidth - Style.space(20))
        anchors.verticalCenter: parent.verticalCenter
        text: (root.permission && root.permission.title ? root.permission.title + ": " : "") + root.summaryText
        color: Commons.Color.popups.text
        font.family: Style.font.family
        font.pixelSize: 12
        elide: Text.ElideRight
      }
    }

    Row {
      spacing: Style.space(6)

      Ui.Button {
        text: "Allow once"
        foreground: Commons.Color.popups.text
        background: Commons.Color.popups.background
        accent: Commons.Color.accent
        onClicked: root.responded("once")
      }

      Ui.Button {
        text: "Always allow"
        foreground: Commons.Color.popups.text
        background: Commons.Color.popups.background
        accent: Commons.Color.accent
        onClicked: root.responded("always")
      }

      Ui.Button {
        text: "Deny"
        foreground: Commons.Color.urgent
        background: Commons.Color.popups.background
        accent: Commons.Color.urgent
        onClicked: root.responded("reject")
      }
    }
  }
}
