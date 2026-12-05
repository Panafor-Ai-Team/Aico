const toolCallStart = '<tool_call>';
const wireMarkup = /```|<tool_call>/gu;

export function readAssistantText(value: string, streaming = false) {
  let inCodeBlock = false;
  for (const match of value.matchAll(wireMarkup)) {
    if (match[0] === '```') inCodeBlock = !inCodeBlock;
    else if (!inCodeBlock)
      return { hasRawToolCall: true, text: value.slice(0, match.index).trimEnd() };
  }

  if (!inCodeBlock) {
    const start = value.lastIndexOf('<');
    const suffix = value.slice(start);
    if (
      start >= 0 &&
      toolCallStart.startsWith(suffix) &&
      (streaming || suffix.startsWith('<tool_'))
    )
      return { hasRawToolCall: !streaming, text: value.slice(0, start) };
  }

  return { hasRawToolCall: false, text: value };
}
