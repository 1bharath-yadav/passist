import QtQuick
import Quickshell
import Quickshell.Wayland
import qs.Commons
import qs.Commons as Commons
import qs.Ui as Ui

Ui.OverlayWindow {
  id: root

  required property var hostWidget

  readonly property string voiceState: hostWidget ? String(hostWidget.voiceStateName || "idle") : "idle"
  readonly property bool speaking: hostWidget ? !!hostWidget.speaking : false
  readonly property bool muted: hostWidget ? !!hostWidget.voiceMuted : true
  readonly property bool busy: hostWidget ? !!hostWidget.busy : false
  readonly property bool activeAudio: speaking || !muted || (hostWidget && !!hostWidget.pttActive)
  readonly property bool shouldShow: !!hostWidget
    && !!hostWidget.voiceHudEnabled
    && !hostWidget.barSessionLocked
    && !!hostWidget.gatewayConnected
    && (activeAudio || busy || voiceState === "connecting" || voiceState === "circuit_open" || voiceState === "unavailable")

  readonly property real activeLevel: speaking
    ? (hostWidget ? hostWidget.outputLevel : 0)
    : (hostWidget ? hostWidget.inputLevel : 0)

  readonly property string statusWord: {
    if (voiceState === "circuit_open" || voiceState === "unavailable") return "Offline"
    if (voiceState === "connecting") return "Connecting"
    if (speaking) return "Speaking"
    if (busy) return "Thinking"
    if (!muted) return "Listening"
    return "Idle"
  }

  shown: shouldShow
  shownLayer: WlrLayer.Top
  shownKeyboardFocus: WlrKeyboardFocus.None
  WlrLayershell.namespace: "omarchy-passist-hud"

  anchors {
    bottom: true
    right: true
  }
  margins {
    bottom: Style.gapsOut + Style.space(12)
    right: Style.gapsOut + Style.space(12)
  }

  implicitWidth: pill.width + Style.space(8)
  implicitHeight: pill.height + Style.space(8)
  color: "transparent"
  mask: Region {}

  Rectangle {
    id: pill
    anchors.centerIn: parent
    width: contentRow.implicitWidth + Style.space(22)
    height: Style.space(34)
    radius: height / 2
    color: Util.alpha(Commons.Color.popups.background, 0.92)
    border.width: 1
    border.color: Util.alpha(Commons.Color.popups.text, 0.16)

    HaloEffect {
      anchors.fill: parent
      voiceState: root.voiceState
      speaking: root.speaking
      muted: root.muted
      level: root.activeLevel
    }

    Row {
      id: contentRow
      anchors.centerIn: parent
      spacing: Style.space(8)

      RobotFace {
        anchors.verticalCenter: parent.verticalCenter
        width: Style.space(16)
        height: Style.space(16)
        active: root.hostWidget ? !!root.hostWidget.voiceReady : false
        busy: root.busy
        speaking: root.speaking
        muted: root.muted
        voiceState: root.voiceState
        gatewayConnected: root.hostWidget ? !!root.hostWidget.gatewayConnected : false
        inputLevel: root.hostWidget ? root.hostWidget.inputLevel : 0
        outputLevel: root.hostWidget ? root.hostWidget.outputLevel : 0
        idleIconSource: root.hostWidget ? root.hostWidget.idleIconUrl : ""
        activeIconSource: root.hostWidget ? root.hostWidget.activeIconUrl : ""
      }

      Text {
        anchors.verticalCenter: parent.verticalCenter
        text: root.statusWord
        color: Commons.Color.popups.text
        font.family: Style.font.family
        font.pixelSize: 12
        font.bold: true
      }

      Row {
        visible: root.activeAudio
        anchors.verticalCenter: parent.verticalCenter
        spacing: 2

        Repeater {
          model: [0.5, 0.9, 0.6]
          delegate: Rectangle {
            required property real modelData
            width: 2
            height: Math.max(4, Math.round(4 + Math.min(1, root.activeLevel * 3.5) * modelData * 10))
            radius: 1
            anchors.verticalCenter: parent.verticalCenter
            color: root.speaking ? Commons.Color.accent : Commons.Color.popups.text
          }
        }
      }
    }
  }
}
