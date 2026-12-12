import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// One selectable card on the Settings page (same look the routing cards had).
Rectangle {
  id: root

  property string label: ""
  property string detail: ""
  property url iconSource: ""
  property bool selected: false
  signal clicked()

  width: Math.max(Style.space(130), 100)
  height: Style.space(66)
  radius: 10
  color: root.selected
    ? Util.alpha(Commons.Color.accent, 0.16)
    : (cardMouse.containsMouse ? Util.alpha(Commons.Color.popups.text, 0.08) : Util.alpha(Commons.Color.popups.text, 0.04))
  border.width: 1
  border.color: root.selected ? Commons.Color.accent : Util.alpha(Commons.Color.popups.text, 0.12)

  Row {
    anchors.fill: parent
    anchors.margins: Style.space(8)
    spacing: Style.space(7)

    Image {
      width: 17
      height: 17
      anchors.verticalCenter: parent.verticalCenter
      source: root.iconSource
      sourceSize.width: 24
      sourceSize.height: 24
      fillMode: Image.PreserveAspectFit
      smooth: true
    }

    Column {
      width: parent.width - Style.space(31)
      anchors.verticalCenter: parent.verticalCenter
      spacing: Style.space(3)

      Text {
        width: parent.width
        text: root.label
        color: root.selected ? Commons.Color.accent : Commons.Color.popups.text
        font.family: Style.font.family
        font.pixelSize: 12
        font.bold: true
        elide: Text.ElideRight
      }

      Text {
        width: parent.width
        text: root.detail
        color: Util.alpha(Commons.Color.popups.text, 0.6)
        font.family: Style.font.family
        font.pixelSize: 10
        elide: Text.ElideRight
      }
    }
  }

  MouseArea {
    id: cardMouse
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    onClicked: root.clicked()
  }
}
