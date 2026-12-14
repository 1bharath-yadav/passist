import QtQuick
import qs.Commons
import qs.Commons as Commons

Item {
  id: root

  property string voiceState: "idle"
  property bool speaking: false
  property bool muted: true
  property real level: 0

  readonly property bool isError: voiceState === "circuit_open" || voiceState === "unavailable"
  readonly property bool isConnecting: voiceState === "connecting"
  readonly property bool isActive: speaking || (!muted && voiceState === "ready")
  readonly property color ringColor: {
    if (isError) return Commons.Color.urgent
    if (isConnecting) return Commons.Color.warning
    return Commons.Color.accent
  }

  Mist {
    anchors.fill: parent
    active: root.isActive || root.isConnecting
    glowColor: root.ringColor
    intensity: root.level
  }

  Rectangle {
    anchors.fill: parent
    radius: height / 2
    color: "transparent"
    border.width: root.isActive || root.isError ? 2 : 1
    border.color: Util.alpha(root.ringColor, root.isActive ? Math.min(0.95, 0.45 + root.level) : 0.6)

    Behavior on border.color {
      enabled: !Style.reduceMotion
      ColorAnimation { duration: 150 }
    }
  }
}
