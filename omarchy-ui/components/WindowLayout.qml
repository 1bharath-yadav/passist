import QtQuick
import Quickshell
import Quickshell.Hyprland

// Window sizing for the assistant: three layouts that Hyprland moves/resizes between.
//   0 = mini (420x240, message box hidden)
//   1 = right-side vertical (420 x screen height)
//   2 = half-screen (50% width x screen height)
// `shownMode` is what the UI draws; it lags `layoutMode` until the window reaches
// its new size, so content never lays out in a stale window.
Item {
  id: root
  visible: false
  width: 0
  height: 0

  // The FloatingWindow being sized (reads panel.visible/width/height).
  required property var panel

  property int layoutMode: 0
  property int shownMode: 0
  property int lastAppliedWidth: compactWidth

  readonly property var targetScreen: Quickshell.screens && Quickshell.screens.length
    ? Quickshell.screens[0] : null
  readonly property int compactWidth: 420
  readonly property int compactHeight: 240
  readonly property int screenWidth: targetScreen ? targetScreen.width : 1920
  readonly property int screenHeight: targetScreen ? targetScreen.height : 900
  readonly property int targetWidth: layoutMode === 2 ? Math.round(screenWidth * 0.5) : compactWidth
  readonly property int targetHeight: layoutMode === 0 ? compactHeight : Math.max(320, screenHeight - 54)

  // The window reached (or was forced to) the requested layout.
  signal committed()

  // Moves and resizes the window to the current layout. Resize first so Hyprland
  // expands/shrinks the window around its center, then move sets the exact
  // top-left coordinate (x, y) without any resize-induced position shift.
  function applyGeometry() {
    var w = targetWidth
    var h = targetHeight
    var x = Math.max(10, Math.round(screenWidth - w - 10))
    lastAppliedWidth = w

    var resize = 'hl.dsp.window.resize({ x = ' + w + ', y = ' + h + ', "exact", window = "title:Passist" })'
    var move = 'hl.dsp.window.move({ x = ' + x + ', y = 42, window = "title:Passist" })'
    Hyprland.dispatch(resize)
    Hyprland.dispatch(move)
  }

  function request(mode) {
    var resizing = panel.visible && mode !== layoutMode
    layoutMode = mode
    if (resizing) {
      applyGeometry()
      settleTimer.restart()
    } else {
      commit()
    }
  }

  function commit() {
    settleTimer.stop()
    shownMode = layoutMode
    committed()
  }

  // Back to mini, without touching the window (used when opening and closing).
  function reset() {
    settleTimer.stop()
    layoutMode = 0
    shownMode = 0
    lastAppliedWidth = compactWidth
  }

  function checkSettled() {
    if (!settleTimer.running) return
    if (Math.abs(panel.width - targetWidth) <= 4 && Math.abs(panel.height - targetHeight) <= 4)
      commit()
  }

  // Fallback if Hyprland clamps the requested size and it never matches exactly.
  Timer {
    id: settleTimer
    interval: 250
    onTriggered: root.commit()
  }
}
