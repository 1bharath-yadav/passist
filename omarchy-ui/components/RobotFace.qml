import QtQuick
import QtQuick.Effects
import qs.Commons
import qs.Commons as Commons

// Compact, theme-tinted assistant state indicator (no idle timers or aura clutter).
Item {
  id: root

  property bool active: false
  property bool busy: false
  property bool speaking: false
  property bool muted: true
  property string voiceState: "idle"
  property bool gatewayConnected: false
  property real inputLevel: 0
  property real outputLevel: 0
  property url idleIconSource: ""
  property url activeIconSource: ""

  readonly property bool offlineError: gatewayConnected && (voiceState === "circuit_open" || voiceState === "unavailable")
  readonly property bool animatedActive: (speaking || (!muted && active)) && !Style.reduceMotion
  readonly property color tintColor: {
    if (!gatewayConnected) return Commons.Color.muted
    if (offlineError) return Commons.Color.urgent
    if (busy || voiceState === "connecting") return Commons.Color.warning
    if (!muted && active) return Commons.Color.accent
    return Commons.Color.bar.text
  }

  implicitWidth: Math.round(Style.bar.iconSlot * 0.72)
  implicitHeight: implicitWidth

  Image {
    id: faceImage
    anchors.centerIn: parent
    width: root.width
    height: root.height
    source: (!root.muted && root.active) || root.speaking ? root.activeIconSource : root.idleIconSource
    sourceSize.width: 32
    sourceSize.height: 32
    fillMode: Image.PreserveAspectFit
    smooth: true
    visible: false
  }

  MultiEffect {
    id: tintedFace
    anchors.fill: faceImage
    source: faceImage
    colorization: 1.0
    colorizationColor: root.tintColor
    opacity: !root.gatewayConnected ? 0.45 : (root.muted && !root.busy && !root.offlineError ? 0.78 : 1.0)
    scale: root.speaking
      ? (1.0 + Math.min(0.12, root.outputLevel * 0.25))
      : (!root.muted && root.active ? (1.0 + Math.min(0.08, root.inputLevel * 0.18)) : 1.0)

    Behavior on scale {
      enabled: !Style.reduceMotion
      NumberAnimation { duration: 90 }
    }
  }
}
