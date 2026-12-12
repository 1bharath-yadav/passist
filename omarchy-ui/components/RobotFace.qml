pragma ComponentBehavior: Bound
import QtQuick
import qs.Commons
import qs.Commons as Commons

Item {
  id: root

  // Only two states: "idle" or "active"
  property string stateMode: "idle"
  readonly property bool isActive: stateMode === "active"
  property color chassisColor: "#e4f0fb"
  property color eyeColor: "#101010"
  property bool hovered: false

  implicitWidth: 32
  implicitHeight: 24

  readonly property int headWidth: Math.min(width, Math.round(height * (32.0 / 22.0)))
  readonly property int headHeight: Math.min(height, Math.round(width * (22.0 / 32.0)))
  readonly property int eyeWidth: 3
  readonly property int eyeHeight: 9
  readonly property int eyeGap: 7

  Item {
    id: headRig
    anchors.centerIn: parent
    width: root.headWidth
    height: root.headHeight

    property real hoverY: 0
    property real hoverAngle: 0

    transform: [
      Translate {
        y: headRig.hoverY
      },
      Rotation {
        origin.x: headRig.width / 2
        origin.y: headRig.height / 2
        angle: headRig.hoverAngle
      }
    ]

    // Active continuous floating/bobbing hover motion
    SequentialAnimation {
      id: activeHoverAnimation
      running: root.isActive
      loops: Animation.Infinite

      ParallelAnimation {
        NumberAnimation { target: headRig; property: "hoverY"; to: -2.0; duration: 450; easing.type: Easing.InOutSine }
        NumberAnimation { target: headRig; property: "hoverAngle"; to: -2.5; duration: 450; easing.type: Easing.InOutSine }
      }
      ParallelAnimation {
        NumberAnimation { target: headRig; property: "hoverY"; to: 1.2; duration: 500; easing.type: Easing.InOutSine }
        NumberAnimation { target: headRig; property: "hoverAngle"; to: 2.5; duration: 500; easing.type: Easing.InOutSine }
      }
    }

    // Reset hover when returning to idle
    NumberAnimation {
      id: resetHoverAnimation
      target: headRig
      properties: "hoverY,hoverAngle"
      to: 0
      duration: 180
      easing.type: Easing.OutQuad
    }

    // Pill chassis
    Rectangle {
      id: chassis
      anchors.fill: parent
      radius: height / 2
      color: root.chassisColor
      border.width: root.isActive ? 1.5 : 0
      border.color: Commons.Color.accent
      smooth: true

      // Active Energy Glow Aura (pulsing accent halo)
      Rectangle {
        id: activeAura
        anchors.fill: parent
        radius: height / 2
        color: Commons.Color.accent
        opacity: 0
        visible: root.isActive

        SequentialAnimation on opacity {
          running: root.isActive
          loops: Animation.Infinite
          NumberAnimation { from: 0.18; to: 0.45; duration: 600; easing.type: Easing.InOutSine }
          NumberAnimation { from: 0.45; to: 0.18; duration: 600; easing.type: Easing.InOutSine }
        }
      }

      // Eye group — translates smoothly with zero anchor constraints
      Item {
        id: eyeGroup
        width: (root.eyeWidth * 2) + root.eyeGap
        height: root.eyeHeight
        x: Math.round((parent.width - width) / 2)
        y: Math.round((parent.height - height) / 2)

        property real gazeX: 0
        property real gazeY: 0
        property real eyeScaleX: 1.0
        property real eyeScaleY: 1.0

        transform: [
          Translate {
            x: eyeGroup.gazeX
            y: eyeGroup.gazeY
          }
        ]

        // Left Eye
        Rectangle {
          id: leftEye
          x: 0
          y: 0
          width: root.eyeWidth
          height: root.eyeHeight
          radius: width / 2
          color: root.eyeColor
          transformOrigin: Item.Center
          transform: [
            Scale {
              origin.x: leftEye.width / 2
              origin.y: leftEye.height / 2
              xScale: eyeGroup.eyeScaleX
              yScale: eyeGroup.eyeScaleY
            }
          ]
        }

        // Right Eye
        Rectangle {
          id: rightEye
          x: root.eyeWidth + root.eyeGap
          y: 0
          width: root.eyeWidth
          height: root.eyeHeight
          radius: width / 2
          color: root.eyeColor
          transformOrigin: Item.Center
          transform: [
            Scale {
              origin.x: rightEye.width / 2
              origin.y: rightEye.height / 2
              xScale: eyeGroup.eyeScaleX
              yScale: eyeGroup.eyeScaleY
            }
          ]
        }
      }
    }
  }

  // --- IDLE GLANCE SEQUENCE (CALM, 120s INTERVAL) ---
  SequentialAnimation {
    id: idleGlanceAnimation

    // Glance Left
    ParallelAnimation {
      NumberAnimation { target: eyeGroup; property: "gazeX"; to: -4.5; duration: 140; easing.type: Easing.OutCubic }
      NumberAnimation { target: eyeGroup; property: "gazeY"; to: 0; duration: 140 }
    }
    PauseAnimation { duration: 900 }

    // Micro-blink shifting Right
    NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 0.08; duration: 65; easing.type: Easing.InQuad }
    ParallelAnimation {
      NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 1.0; duration: 75; easing.type: Easing.OutQuad }
      NumberAnimation { target: eyeGroup; property: "gazeX"; to: 4.5; duration: 170; easing.type: Easing.OutCubic }
      NumberAnimation { target: eyeGroup; property: "gazeY"; to: 0; duration: 170 }
    }
    PauseAnimation { duration: 900 }

    // Micro-blink shifting Down
    NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 0.08; duration: 65; easing.type: Easing.InQuad }
    ParallelAnimation {
      NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 0.72; duration: 75; easing.type: Easing.OutQuad }
      NumberAnimation { target: eyeGroup; property: "eyeScaleX"; to: 0.88; duration: 75 }
      NumberAnimation { target: eyeGroup; property: "gazeX"; to: 0; duration: 130; easing.type: Easing.OutCubic }
      NumberAnimation { target: eyeGroup; property: "gazeY"; to: 3.2; duration: 130; easing.type: Easing.OutCubic }
    }
    PauseAnimation { duration: 1100 }

    // Recovery blink returning to Center
    NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 0.08; duration: 65; easing.type: Easing.InQuad }
    ParallelAnimation {
      NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 1.0; duration: 85; easing.type: Easing.OutQuad }
      NumberAnimation { target: eyeGroup; property: "eyeScaleX"; to: 1.0; duration: 85 }
      NumberAnimation { target: eyeGroup; property: "gazeX"; to: 0; duration: 140; easing.type: Easing.OutCubic }
      NumberAnimation { target: eyeGroup; property: "gazeY"; to: 0; duration: 140; easing.type: Easing.OutCubic }
    }
  }

  // --- ACTIVE EXPRESSIVE SCANNING SEQUENCE ---
  SequentialAnimation {
    id: activeGlanceAnimation

    // 1. Alert Eye Widening + Quick Glance Left
    ParallelAnimation {
      NumberAnimation { target: eyeGroup; property: "gazeX"; to: -5.0; duration: 130; easing.type: Easing.OutCubic }
      NumberAnimation { target: eyeGroup; property: "gazeY"; to: -1.0; duration: 130 }
      NumberAnimation { target: eyeGroup; property: "eyeScaleX"; to: 1.22; duration: 130 }
      NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 1.18; duration: 130 }
    }
    PauseAnimation { duration: 250 }

    // 2. Snappy Horizontal Sweep across to Right
    ParallelAnimation {
      NumberAnimation { target: eyeGroup; property: "gazeX"; to: 5.0; duration: 190; easing.type: Easing.InOutCubic }
      NumberAnimation { target: eyeGroup; property: "gazeY"; to: -0.5; duration: 190 }
    }
    PauseAnimation { duration: 250 }

    // 3. Quick Robotic Double-Blink
    NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 0.08; duration: 55; easing.type: Easing.InQuad }
    NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 1.18; duration: 60; easing.type: Easing.OutQuad }
    PauseAnimation { duration: 60 }
    NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 0.08; duration: 55; easing.type: Easing.InQuad }
    ParallelAnimation {
      NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 1.25; duration: 65; easing.type: Easing.OutQuad }
      NumberAnimation { target: eyeGroup; property: "gazeX"; to: 0; duration: 90 }
      NumberAnimation { target: eyeGroup; property: "gazeY"; to: -2.0; duration: 90 }
    }
    PauseAnimation { duration: 320 }

    // 4. Return to Center
    ParallelAnimation {
      NumberAnimation { target: eyeGroup; property: "eyeScaleX"; to: 1.0; duration: 90 }
      NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 1.0; duration: 90 }
      NumberAnimation { target: eyeGroup; property: "gazeX"; to: 0; duration: 90 }
      NumberAnimation { target: eyeGroup; property: "gazeY"; to: 0; duration: 90 }
    }
    PauseAnimation { duration: 180 }

    onFinished: {
      if (root.isActive) {
        activeRestartTimer.restart()
      }
    }
  }

  // Single casual natural blink (idle)
  SequentialAnimation {
    id: casualBlinkAnimation
    NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 0.08; duration: 65; easing.type: Easing.InQuad }
    NumberAnimation { target: eyeGroup; property: "eyeScaleY"; to: 1.0; duration: 75; easing.type: Easing.OutQuad }
  }

  // 2-minute master cycle timer for the idle glance sequence
  Timer {
    id: idleMasterTimer
    interval: 120000 // 2 minutes (120s)
    repeat: true
    running: !root.isActive
    onTriggered: {
      if (!idleGlanceAnimation.running) idleGlanceAnimation.start()
    }
  }

  // Periodic living blinks every 7 seconds during idle so the face feels alive
  Timer {
    id: livingBlinkTimer
    interval: 7000
    repeat: true
    running: !root.isActive
    onTriggered: {
      if (!idleGlanceAnimation.running) casualBlinkAnimation.start()
    }
  }

  // Active restart timer: continuous lively loop
  Timer {
    id: activeRestartTimer
    interval: 120
    repeat: false
    onTriggered: {
      if (root.isActive && !activeGlanceAnimation.running) {
        activeGlanceAnimation.start()
      }
    }
  }

  // Boot glance timer: plays 1.2s after start so user immediately sees glance in action
  Timer {
    id: bootGlanceTimer
    interval: 1200
    repeat: false
    onTriggered: {
      if (!root.isActive && !idleGlanceAnimation.running) {
        idleGlanceAnimation.start()
      }
    }
  }

  // Interactive hover glance: when user hovers on bar robot, blink
  onHoveredChanged: {
    if (hovered && !root.isActive && !idleGlanceAnimation.running) {
      casualBlinkAnimation.start()
    }
  }

  onStateModeChanged: {
    idleGlanceAnimation.stop()
    activeGlanceAnimation.stop()
    casualBlinkAnimation.stop()
    activeRestartTimer.stop()

    eyeGroup.gazeX = 0
    eyeGroup.gazeY = 0
    eyeGroup.eyeScaleX = 1.0
    eyeGroup.eyeScaleY = 1.0

    if (isActive) {
      activeGlanceAnimation.start()
    } else {
      resetHoverAnimation.start()
      idleMasterTimer.restart()
      livingBlinkTimer.restart()
      bootGlanceTimer.restart()
    }
  }

  Component.onCompleted: {
    if (root.isActive) {
      activeGlanceAnimation.start()
    } else {
      bootGlanceTimer.restart()
    }
  }
}
