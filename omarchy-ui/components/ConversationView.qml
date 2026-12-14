import QtQuick
import QtQuick.Effects
import qs.Commons
import qs.Commons as Commons

// Clean chat transcript view: zero telemetry footer, clear offline notice banner when voice is unreachable.
Item {
  id: root

  property var items: []
  property var pendingTurn: null
  property bool busy: false
  property string statusText: "Thinking..."
  property string voiceError: ""
  property color foreground: Commons.Color.popups.text
  property bool followingLatest: true
  property bool showScrollToLatest: false

  function scrollToBottom() {
    followingLatest = true
    showScrollToLatest = false
    Qt.callLater(function() {
      var target = Math.max(0, flick.contentHeight - flick.height)
      flick.contentY = target
    })
  }

  onItemsChanged: {
    if (followingLatest) scrollToBottom()
  }

  onPendingTurnChanged: {
    if (followingLatest) scrollToBottom()
  }

  Flickable {
    id: flick
    anchors.fill: parent
    contentWidth: width
    contentHeight: Math.max(height, turnsColumn.implicitHeight)
    clip: true
    boundsBehavior: Flickable.StopAtBounds

    onContentYChanged: {
      var atBottom = contentHeight <= height || (contentY + height >= contentHeight - 16)
      root.followingLatest = atBottom
      root.showScrollToLatest = !atBottom && (root.items.length > 0 || !!root.pendingTurn)
    }

    Column {
      id: turnsColumn
      width: flick.width
      spacing: Style.space(10)

      Rectangle {
        visible: root.voiceError.length > 0
        width: parent.width
        height: visible ? errText.implicitHeight + Style.space(10) : 0
        radius: 8
        color: Util.alpha(Commons.Color.urgent, 0.12)
        border.width: 1
        border.color: Util.alpha(Commons.Color.urgent, 0.35)

        Text {
          id: errText
          anchors.fill: parent
          anchors.margins: Style.space(5)
          text: root.voiceError
          color: Commons.Color.popups.text
          font.family: Style.font.family
          font.pixelSize: 11
          wrapMode: Text.Wrap
        }
      }

      Text {
        visible: (!root.items || root.items.length === 0) && !root.pendingTurn && !root.busy
        width: parent.width
        topPadding: Style.space(18)
        horizontalAlignment: Text.AlignHCenter
        text: "Ask anything, type / for commands, or use Super+H for voice."
        color: Util.alpha(root.foreground, 0.5)
        font.family: Style.font.family
        font.pixelSize: 12
        wrapMode: Text.Wrap
      }

      Repeater {
        model: root.items || []

        delegate: Column {
          required property var modelData
          required property int index

          width: turnsColumn.width
          spacing: Style.space(8)

          UserMessage {
            visible: String(modelData.user || "").length > 0
            text: String(modelData.user || "")
            foreground: root.foreground
          }

          AssistantMessage {
            visible: String(modelData.assistant || "").length > 0 || (Array.isArray(modelData.tool_calls) && modelData.tool_calls.length > 0)
            text: String(modelData.assistant || "")
            route: String(modelData.route || "")
            model: String(modelData.model || "")
            toolCalls: Array.isArray(modelData.tool_calls) ? modelData.tool_calls : []
            foreground: root.foreground
          }
        }
      }

      Column {
        visible: !!root.pendingTurn
        width: turnsColumn.width
        spacing: Style.space(8)

        UserMessage {
          visible: !!root.pendingTurn && String(root.pendingTurn.user || "").length > 0
          text: root.pendingTurn ? String(root.pendingTurn.user || "") : ""
          foreground: root.foreground
        }

        AssistantMessage {
          visible: !!root.pendingTurn && (String(root.pendingTurn.assistant || "").length > 0 || (Array.isArray(root.pendingTurn.tool_calls) && root.pendingTurn.tool_calls.length > 0))
          text: root.pendingTurn ? String(root.pendingTurn.assistant || "") : ""
          route: root.pendingTurn ? String(root.pendingTurn.route || "") : ""
          model: root.pendingTurn ? String(root.pendingTurn.model || "") : ""
          toolCalls: root.pendingTurn && Array.isArray(root.pendingTurn.tool_calls) ? root.pendingTurn.tool_calls : []
          foreground: root.foreground
        }
      }

      Text {
        visible: root.busy
        width: parent.width
        text: root.statusText
        color: Util.alpha(root.foreground, 0.58)
        font.family: Style.font.family
        font.pixelSize: 11
      }
    }
  }

  Rectangle {
    visible: root.showScrollToLatest
    anchors.right: parent.right
    anchors.bottom: parent.bottom
    anchors.margins: Style.space(8)
    width: Style.space(26)
    height: Style.space(26)
    radius: 13
    color: Commons.Color.popups.background
    border.width: 1
    border.color: Util.alpha(root.foreground, 0.2)

    Image {
      id: downArrow
      anchors.centerIn: parent
      width: 13
      height: 13
      source: Qt.resolvedUrl("../../assets/icons/arrow-down.svg")
      sourceSize.width: 20
      sourceSize.height: 20
      visible: false
    }

    MultiEffect {
      anchors.fill: downArrow
      source: downArrow
      colorization: 1.0
      colorizationColor: root.foreground
    }

    MouseArea {
      anchors.fill: parent
      cursorShape: Qt.PointingHandCursor
      onClicked: root.scrollToBottom()
    }
  }
}
