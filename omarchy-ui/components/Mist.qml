import QtQuick
import qs.Commons
import qs.Commons as Commons

// Lightweight translucent glow layer for the corner Voice HUD (zero custom shader blobs).
Item {
  id: root

  property bool active: false
  property color glowColor: Commons.Color.accent
  property real intensity: 0.25

  opacity: active ? Math.min(0.5, 0.18 + intensity * 0.4) : 0.0

  Behavior on opacity {
    enabled: !Style.reduceMotion
    NumberAnimation { duration: 180 }
  }

  Rectangle {
    id: driftRect
    anchors.centerIn: parent
    width: parent.width * 1.15
    height: parent.height * 1.15
    radius: height / 2
    gradient: Gradient {
      orientation: Gradient.Horizontal
      GradientStop { position: 0.0; color: Util.alpha(root.glowColor, 0.04) }
      GradientStop { position: 0.5; color: Util.alpha(root.glowColor, 0.28) }
      GradientStop { position: 1.0; color: Util.alpha(root.glowColor, 0.04) }
    }

    SequentialAnimation on scale {
      running: root.active && !Style.reduceMotion
      loops: Animation.Infinite
      NumberAnimation { from: 0.96; to: 1.04; duration: 1100; easing.type: Easing.InOutSine }
      NumberAnimation { from: 1.04; to: 0.96; duration: 1100; easing.type: Easing.InOutSine }
    }
  }
}
