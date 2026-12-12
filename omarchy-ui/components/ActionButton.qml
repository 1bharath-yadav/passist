import QtQuick
import QtQuick.Controls
import QtQuick.Effects
import qs.Commons
import qs.Commons as Commons
import qs.Ui

Item {
  id: root

  property url iconSource: ""
  property string tooltip: ""
  property bool active: false
  property bool danger: false
  signal clicked()

  implicitWidth: 28
  implicitHeight: 28
  width: implicitWidth
  height: implicitHeight
  opacity: enabled ? 1 : 0.45

  Rectangle {
    anchors.fill: parent
    radius: 8
    color: root.danger && mouse.containsMouse
      ? Util.alpha(Commons.Color.urgent, 0.22)
      : (root.active ? Util.alpha(Commons.Color.accent, 0.2) : (mouse.containsMouse ? Util.alpha(Commons.Color.popups.text, 0.1) : "transparent"))
    border.width: root.active ? 1 : 0
    border.color: Commons.Color.accent
  }

  Image {
    id: iconImg
    anchors.centerIn: parent
    width: 15
    height: 15
    source: root.iconSource
    sourceSize.width: 24
    sourceSize.height: 24
    fillMode: Image.PreserveAspectFit
    smooth: true
    visible: false
  }

  MultiEffect {
    anchors.fill: iconImg
    source: iconImg
    colorization: 1.0
    colorizationColor: root.danger && mouse.containsMouse
      ? Commons.Color.urgent
      : (root.active ? Commons.Color.accent : Commons.Color.popups.text)
    opacity: root.active ? 1.0 : (mouse.containsMouse ? 0.95 : 0.75)
  }

  MouseArea {
    id: mouse
    anchors.fill: parent
    hoverEnabled: true
    enabled: root.enabled
    cursorShape: Qt.PointingHandCursor
    onClicked: root.clicked()
    ToolTip.visible: containsMouse && root.tooltip.length > 0
    ToolTip.text: root.tooltip
    ToolTip.delay: 450
  }
}
