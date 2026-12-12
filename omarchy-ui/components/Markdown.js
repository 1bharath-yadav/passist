.pragma library

function escapeHtml(value) {
  var text = String(value === null || value === undefined ? "" : value)
  text = text.split("&").join("&amp;")
  text = text.split("<").join("&lt;")
  text = text.split(">").join("&gt;")
  text = text.split('"').join("&quot;")
  text = text.split("'").join("&#39;")
  return text
}

function replacePairs(text, marker, before, after) {
  var parts = text.split(marker)
  if (parts.length < 3 || parts.length % 2 === 0) return text
  var output = parts[0]
  for (var i = 1; i < parts.length; i += 2) {
    output += before + parts[i] + after + parts[i + 1]
  }
  return output
}

function inlineMarkdown(value) {
  var text = escapeHtml(value)
  text = replacePairs(text, "`", "<code style='background-color:rgba(128,128,128,0.15); border-radius:3px; padding:1px 4px;'>", "</code>")
  text = replacePairs(text, "**", "<b>", "</b>")
  text = replacePairs(text, "~~", "<s>", "</s>")
  text = replacePairs(text, "*", "<i>", "</i>")
  return text
}

function tableCells(line) {
  var text = String(line || "").trim()
  if (text.startsWith("|")) text = text.slice(1)
  if (text.endsWith("|")) text = text.slice(0, text.length - 1)
  return text.split("|").map(function(cell) { return cell.trim() })
}

function isTableSeparator(line) {
  var cells = tableCells(line)
  if (cells.length === 0) return false
  for (var i = 0; i < cells.length; i++) {
    var cell = cells[i].split(":").join("").split("-").join("")
    if (cell.length !== 0) return false
    if (cells[i].indexOf("---") < 0) return false
  }
  return true
}

function cleanAssistantText(source) {
  var text = String(source === null || source === undefined ? "" : source)
    .split(String.fromCharCode(13)).join("")
  var lines = text.split(String.fromCharCode(10))
  var footerStart = -1

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim()
    while (line.length > 0 && line.charAt(0) === "*")
      line = line.slice(1).trim()
    while (line.length > 0 && line.charAt(line.length - 1) === "*")
      line = line.slice(0, -1).trim()

    var lowerLine = line.toLowerCase()
    if (lowerLine.indexOf("skipped:") === 0 || lowerLine.indexOf("risk:") === 0) {
      footerStart = i
      break
    }
  }

  if (footerStart >= 0) {
    if (footerStart > 0 && lines[footerStart - 1].trim() === "---")
      footerStart--
    while (footerStart > 0 && lines[footerStart - 1].trim().length === 0)
      footerStart--
    lines = lines.slice(0, footerStart)
  }

  while (lines.length > 0 && lines[lines.length - 1].trim().length === 0)
    lines.pop()

  return lines.join(String.fromCharCode(10))
}

function renderMarkdown(source) {
  var newline = String.fromCharCode(10)
  var carriageReturn = String.fromCharCode(13)
  var lines = String(source || "").split(carriageReturn).join("").split(newline)
  var output = []
  var paragraph = []
  var listType = ""
  var inCode = false
  var codeLines = []

  function closeList() {
    if (listType.length > 0) output.push("</" + listType + ">")
    listType = ""
  }

  function flushParagraph() {
    if (paragraph.length > 0) {
      output.push("<p style='margin:2px 0 8px 0;'>" + paragraph.join("<br/>") + "</p>")
      paragraph = []
    }
  }

  function flushText() {
    flushParagraph()
    closeList()
  }

  for (var i = 0; i < lines.length; i++) {
    var line = lines[i]
    var trimmed = line.trim()

    if (trimmed.startsWith("```")) {
      if (inCode) {
        output.push("<pre style='background-color:rgba(128,128,128,0.12); border-radius:6px; padding:8px; white-space:pre-wrap;'><code>" +
          escapeHtml(codeLines.join(newline)) + "</code></pre>")
        codeLines = []
        inCode = false
      } else {
        flushText()
        inCode = true
      }
      continue
    }

    if (inCode) {
      codeLines.push(line)
      continue
    }

    if (trimmed.length === 0) {
      flushText()
      continue
    }

    if (trimmed === "---" || trimmed === "***" || trimmed === "___") {
      flushText()
      output.push("<hr/>")
      continue
    }

    if (i + 1 < lines.length && trimmed.indexOf("|") >= 0 && isTableSeparator(lines[i + 1])) {
      flushText()
      var headers = tableCells(trimmed)
      i += 2
      var rows = []
      while (i < lines.length && lines[i].trim().indexOf("|") >= 0 && lines[i].trim().length > 0) {
        rows.push(tableCells(lines[i]))
        i++
      }
      i--
      output.push("<table width='100%' border='1' cellspacing='0' cellpadding='5'><thead><tr>")
      for (var h = 0; h < headers.length; h++) {
        output.push("<th align='left'>" + inlineMarkdown(headers[h]) + "</th>")
      }
      output.push("</tr></thead><tbody>")
      for (var r = 0; r < rows.length; r++) {
        output.push("<tr>")
        for (var c = 0; c < rows[r].length; c++) {
          output.push("<td>" + inlineMarkdown(rows[r][c]) + "</td>")
        }
        output.push("</tr>")
      }
      output.push("</tbody></table>")
      continue
    }

    var headingLevel = 0
    while (headingLevel < trimmed.length && headingLevel < 4 && trimmed.charAt(headingLevel) === "#") {
      headingLevel++
    }
    if (headingLevel > 0 && trimmed.charAt(headingLevel) === " ") {
      flushText()
      var headingText = trimmed.slice(headingLevel + 1)
      output.push("<h" + headingLevel + " style='margin:5px 0 3px 0;'>" +
        inlineMarkdown(headingText) + "</h" + headingLevel + ">")
      continue
    }

    if (trimmed.startsWith(">")) {
      flushText()
      output.push("<blockquote style='margin:4px 0; padding-left:8px; border-left:2px solid rgba(128,128,128,0.4); opacity:0.85;'>" +
        inlineMarkdown(trimmed.slice(1).trim()) + "</blockquote>")
      continue
    }

    var itemText = ""
    var nextListType = ""
    if (trimmed.startsWith("- ") || trimmed.startsWith("* ") || trimmed.startsWith("+ ")) {
      nextListType = "ul"
      itemText = trimmed.slice(2)
    } else {
      var dot = trimmed.indexOf(". ")
      var rightParen = trimmed.indexOf(") ")
      var splitAt = dot > 0 ? dot : rightParen
      if (splitAt > 0) {
        var prefix = trimmed.slice(0, splitAt)
        var numeric = true
        for (var n = 0; n < prefix.length; n++) {
          if (prefix.charCodeAt(n) < 48 || prefix.charCodeAt(n) > 57) numeric = false
        }
        if (numeric) {
          nextListType = "ol"
          itemText = trimmed.slice(splitAt + 2)
        }
      }
    }

    if (nextListType.length > 0) {
      flushParagraph()
      if (listType !== nextListType) {
        closeList()
        listType = nextListType
        output.push("<" + listType + " style='margin:3px 0; padding-left:20px;'>")
      }
      output.push("<li>" + inlineMarkdown(itemText) + "</li>")
      continue
    }

    closeList()
    paragraph.push(inlineMarkdown(line))
  }

  if (inCode) {
    output.push("<pre style='background-color:rgba(128,128,128,0.12); border-radius:6px; padding:8px; white-space:pre-wrap;'><code>" +
      escapeHtml(codeLines.join(newline)) + "</code></pre>")
  }
  flushText()
  return output.join("")
}
