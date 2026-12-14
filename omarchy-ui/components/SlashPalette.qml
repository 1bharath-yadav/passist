import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui as Ui

Rectangle {
  id: root

  property bool open: false
  property int stage: 1
  property var activeCommand: null
  property var items: []
  property int selectedIndex: 0

  signal commandSelected(var item)
  signal optionSelected(var command, var option)
  signal stepBack()
  signal closeRequested()

  readonly property int rowHeight: Style.space(30)
  readonly property int maxVisibleRows: 6
  readonly property int maxHeight: parent && parent.height > 0 ? Math.min(Style.space(220), parent.height) : Style.space(220)

  visible: open
  height: visible
    ? Math.min(maxHeight, headerItem.height + Math.max(1, Math.min(maxVisibleRows, items.length)) * rowHeight + Style.space(10))
    : 0
  radius: Style.cornerRadius > 0 ? Style.cornerRadius : 10
  color: Commons.Color.popups.background
  border.width: 1
  border.color: Util.alpha(Commons.Color.popups.text, 0.16)
  clip: true

  onItemsChanged: {
    selectedIndex = items.length > 0 ? Math.min(selectedIndex, items.length - 1) : 0
    if (selectedIndex < 0) selectedIndex = 0
    pointerGate.reset()
  }

  onOpenChanged: {
    if (open) {
      selectedIndex = 0
      pointerGate.reset()
      Qt.callLater(revealCursor)
    }
  }

  function revealCursor() {
    if (!items || items.length === 0) return
    var peek = rowHeight * 0.5
    var top = selectedIndex * rowHeight
    var bottom = top + rowHeight
    var targetY = listFlickable.contentY
    if (top - peek < targetY) targetY = Math.max(0, top - peek)
    else if (bottom + peek > targetY + listFlickable.height) {
      targetY = Math.min(Math.max(0, listFlickable.contentHeight - listFlickable.height), bottom + peek - listFlickable.height)
    }
    listFlickable.contentY = targetY
  }

  function moveSelection(delta) {
    if (!items || items.length === 0) return
    selectedIndex = (selectedIndex + delta + items.length) % items.length
    revealCursor()
  }

  function activateIndex(index) {
    if (!items || index < 0 || index >= items.length) return
    var chosen = items[index]
    if (stage === 1) root.commandSelected(chosen)
    else root.optionSelected(activeCommand, chosen)
  }

  function handleKey(event) {
    if (!open) return false
    if (event.key === Qt.Key_Up) {
      moveSelection(-1)
      event.accepted = true
      return true
    }
    if (event.key === Qt.Key_Down) {
      moveSelection(1)
      event.accepted = true
      return true
    }
    if (event.key === Qt.Key_Tab || event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
      activateIndex(selectedIndex)
      event.accepted = true
      return true
    }
    if (event.key === Qt.Key_Escape) {
      if (stage === 2) root.stepBack()
      else root.closeRequested()
      event.accepted = true
      return true
    }
    return false
  }

  Ui.PointerMoveGate {
    id: pointerGate
    referenceItem: listFlickable
  }

  Item {
    id: headerItem
    anchors.top: parent.top
    anchors.left: parent.left
    anchors.right: parent.right
    height: Style.space(22)

    Text {
      anchors.verticalCenter: parent.verticalCenter
      anchors.left: parent.left
      anchors.right: parent.right
      anchors.leftMargin: Style.space(10)
      anchors.rightMargin: Style.space(10)
      text: root.stage === 2 && root.activeCommand
        ? (root.activeCommand.label + "  |  Esc to go back")
        : "Commands  |  Tab or Enter to select"
      color: Util.alpha(Commons.Color.popups.text, 0.58)
      font.family: Style.font.family
      font.pixelSize: 10
      elide: Text.ElideRight
    }
  }

  Flickable {
    id: listFlickable
    anchors.top: headerItem.bottom
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.bottom: parent.bottom
    anchors.leftMargin: Style.space(4)
    anchors.rightMargin: Style.space(4)
    anchors.bottomMargin: Style.space(4)
    contentWidth: width
    contentHeight: rowsColumn.implicitHeight
    clip: true
    boundsBehavior: Flickable.StopAtBounds

    Column {
      id: rowsColumn
      width: listFlickable.width

      Repeater {
        model: root.items

        delegate: Item {
          required property var modelData
          required property int index

          width: rowsColumn.width
          height: root.rowHeight

          Ui.PopupMenuRow {
            anchors.fill: parent
            text: modelData.detail ? (modelData.label + "  -  " + modelData.detail) : modelData.label
            checked: !!modelData.checked
            highlighted: index === root.selectedIndex
            submenu: root.stage === 1 && !!(modelData.options && modelData.options.length > 0)
            onTriggered: root.activateIndex(index)
          }

          MouseArea {
            anchors.fill: parent
            hoverEnabled: true
            acceptedButtons: Qt.LeftButton
            cursorShape: Qt.PointingHandCursor
            onEntered: {
              if (pointerGate.allowInitialSample() || pointerGate.moved(this, { x: mouseX, y: mouseY })) {
                root.selectedIndex = index
              }
            }
            onPositionChanged: function(mouse) {
              if (pointerGate.moved(this, mouse)) root.selectedIndex = index
            }
            onClicked: root.activateIndex(index)
          }
        }
      }

      Text {
        visible: !root.items || root.items.length === 0
        width: rowsColumn.width
        height: root.rowHeight
        verticalAlignment: Text.AlignVCenter
        leftPadding: Style.space(10)
        text: "No matching command"
        color: Util.alpha(Commons.Color.popups.text, 0.52)
        font.family: Style.font.family
        font.pixelSize: 12
      }
    }
  }
}
