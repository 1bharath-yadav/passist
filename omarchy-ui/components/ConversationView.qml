pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls
import QtQuick.Effects
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui

Item {
  id: root

  property var items: []
  property var pendingTurn: null
  property bool busy: false
  property string statusText: "Working…"
  property color foreground: Commons.Color.popups.text
  property bool followingLatest: true
  property bool showScrollToLatest: false

  anchors.fill: parent
  clip: true

  function scrollToLatest() {
    followingLatest = true
    showScrollToLatest = false
    transcriptScroll.contentY = Math.max(0, transcriptScroll.contentHeight - transcriptScroll.height)
  }

  function prepareForNewTurn() {
    followingLatest = true
    Qt.callLater(scrollToLatest)
  }

  Flickable {
    id: transcriptScroll
    anchors.fill: parent
    anchors.rightMargin: Style.space(3)
    contentWidth: width
    contentHeight: transcriptColumn.implicitHeight
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    flickableDirection: Flickable.VerticalFlick

    Column {
      id: transcriptColumn
      width: transcriptScroll.width
      spacing: Style.space(14)

      Repeater {
        model: root.items

        delegate: Column {
          id: turnDelegate
          required property var modelData
          required property int index
          width: transcriptColumn.width
          spacing: Style.space(7)

          UserMessage {
            width: turnDelegate.width
            text: String(turnDelegate.modelData.user || "")
            foreground: root.foreground
            visible: String(turnDelegate.modelData.user || "").length > 0
          }

          AssistantMessage {
            width: turnDelegate.width
            text: String(turnDelegate.modelData.assistant || "")
            route: String(turnDelegate.modelData.route || "")
            model: String(turnDelegate.modelData.model || turnDelegate.modelData.provider || "")
            toolCalls: turnDelegate.modelData.tool_calls || []
            foreground: root.foreground
            visible: String(turnDelegate.modelData.assistant || "").length > 0 || (turnDelegate.modelData.tool_calls && turnDelegate.modelData.tool_calls.length > 0)
          }

        }
      }

      Column {
        visible: root.pendingTurn !== null
        width: transcriptColumn.width
        spacing: Style.space(7)

        UserMessage {
          width: parent.width
          text: root.pendingTurn ? String(root.pendingTurn.user || "") : ""
          foreground: root.foreground
          visible: root.pendingTurn !== null
        }

        AssistantMessage {
          width: transcriptColumn.width
          text: root.pendingTurn ? String(root.pendingTurn.assistant || "") : ""
          route: root.pendingTurn ? String(root.pendingTurn.route || "") : ""
          model: root.pendingTurn ? String(root.pendingTurn.model || "") : ""
          toolCalls: root.pendingTurn && root.pendingTurn.tool_calls ? root.pendingTurn.tool_calls : []
          foreground: root.foreground
          visible: root.pendingTurn !== null && (String(root.pendingTurn.assistant || "").length > 0 || (root.pendingTurn.tool_calls ? root.pendingTurn.tool_calls.length > 0 : false))
        }

        Row {
          spacing: 7
          visible: root.busy && (!root.pendingTurn || String(root.pendingTurn.assistant || "").length === 0)
          height: Style.space(20)

          Rectangle {
            width: 6
            height: 6
            radius: 3
            color: Commons.Color.accent
            anchors.verticalCenter: parent.verticalCenter
          }

          Text {
            text: root.statusText
            color: Util.alpha(root.foreground, 0.62)
            font.family: Style.font.family
            font.pixelSize: 12
            anchors.verticalCenter: parent.verticalCenter
          }
        }
      }

      Column {
        visible: root.items.length === 0 && root.pendingTurn === null
        width: transcriptColumn.width
        topPadding: Style.space(22)
        spacing: Style.space(8)

        Text {
          width: parent.width
          text: "Your conversation starts here"
          color: root.foreground
          font.family: Style.font.family
          font.pixelSize: 15
          font.bold: true
          horizontalAlignment: Text.AlignHCenter
        }

        Text {
          width: parent.width * 0.86
          anchors.horizontalCenter: parent.horizontalCenter
          text: "Type a prompt below or speak to begin."
          color: Util.alpha(root.foreground, 0.62)
          font.family: Style.font.family
          font.pixelSize: 12
          wrapMode: Text.Wrap
          horizontalAlignment: Text.AlignHCenter
        }
      }
    }

    onContentHeightChanged: {
      if (root.followingLatest || contentHeight <= height)
        Qt.callLater(root.scrollToLatest)
      else
        root.showScrollToLatest = true
    }

    onContentYChanged: {
      var atBottom = contentY + height >= contentHeight - Style.space(24)
      root.followingLatest = atBottom
      root.showScrollToLatest = !atBottom && contentHeight > height
    }

    onHeightChanged: {
      if (root.followingLatest) Qt.callLater(root.scrollToLatest)
    }

    ScrollBar.vertical: ScrollBar {
      policy: ScrollBar.AsNeeded
      width: Style.space(4)
    }
  }

  Rectangle {
    id: scrollToLatestButton
    z: 3
    anchors.horizontalCenter: parent.horizontalCenter
    anchors.bottom: parent.bottom
    anchors.bottomMargin: Style.space(9)
    width: Style.space(34)
    height: Style.space(30)
    radius: 12
    color: Util.alpha(Commons.Color.popups.background, 0.95)
    border.width: 1
    border.color: Util.alpha(Commons.Color.popups.border, 0.45)
    opacity: root.showScrollToLatest ? 1 : 0
    visible: opacity > 0
    Behavior on opacity {
      NumberAnimation { duration: 140 }
    }

    Image {
      id: scrollDownIcon
      anchors.centerIn: parent
      source: Qt.resolvedUrl("../../assets/icons/arrow-down.svg")
      sourceSize.width: 24
      sourceSize.height: 24
      width: 15
      height: 15
      fillMode: Image.PreserveAspectFit
      visible: false
    }

    MultiEffect {
      anchors.fill: scrollDownIcon
      source: scrollDownIcon
      colorization: 1.0
      colorizationColor: Commons.Color.popups.text
    }

    MouseArea {
      anchors.fill: parent
      cursorShape: Qt.PointingHandCursor
      onClicked: root.scrollToLatest()
      ToolTip.visible: containsMouse
      ToolTip.text: "Scroll to latest response"
      hoverEnabled: true
    }
  }

  onItemsChanged: {
    if (root.followingLatest) Qt.callLater(root.scrollToLatest)
    else root.showScrollToLatest = true
  }

  onPendingTurnChanged: {
    if (root.pendingTurn !== null) prepareForNewTurn()
  }
}
