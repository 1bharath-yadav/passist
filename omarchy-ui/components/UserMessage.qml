import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

Item {
  id: root

  property string text: ""
  property color foreground: Commons.Color.popups.text

  width: parent ? parent.width : implicitWidth
  implicitHeight: bubble.height

  TextMetrics {
    id: textMetrics
    font.family: Style.font.family
    font.pixelSize: 13
    text: root.text
  }

  Rectangle {
    id: bubble
    width: Math.max(Style.space(44), Math.min(root.width * 0.88, textMetrics.advanceWidth + Style.space(22)))
    height: messageText.implicitHeight + Style.space(16)
    anchors.right: parent.right
    radius: 12
    color: Util.alpha(Commons.Color.popups.text, 0.08)
    border.width: 1
    border.color: Util.alpha(Commons.Color.popups.text, 0.12)

    Text {
      id: messageText
      anchors.fill: parent
      anchors.margins: Style.space(8)
      text: root.text
      color: root.foreground
      font.family: Style.font.family
      font.pixelSize: 13
      wrapMode: Text.Wrap
      textFormat: Text.PlainText
    }
  }
}
