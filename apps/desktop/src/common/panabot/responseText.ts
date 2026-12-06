const toolCallStart = '<tool_call>';
const wireMarkup = /```|<tool_call>/gu;

export interface RecoveredToolCall {
  function: { arguments: string; name: string };
  id: string;
  type: 'function';
}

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

function parseParameterValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (/^-?\d+(?:\.\d+)?$/u.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isSafeInteger(num) || (trimmed.includes('.') && Number.isFinite(num))) return num;
  }
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

/**
 * Recover valid tool calls when an upstream model emits raw `<tool_call>` markup
 * (XML `<function=name><parameter=k>v</parameter></function>` or JSON payload)
 * instead of structured OpenAI `tool_calls` deltas. Only tools explicitly offered
 * in the current turn are accepted.
 */
export function extractRawToolCalls(
  value: string,
  offeredTools: readonly string[],
): RecoveredToolCall[] {
  if (!offeredTools.length || !value.includes(toolCallStart)) return [];
  const allowed = new Set(offeredTools);
  const recovered: RecoveredToolCall[] = [];
  const blockPattern = /<tool_call>([\s\S]*?)<\/tool_call>/gu;
  let index = 0;

  for (const match of value.matchAll(blockPattern)) {
    if (recovered.length >= 8) break;
    const body = match[1]?.trim();
    if (!body) continue;

    // Format 1: <function=tool_name><parameter=key>val</parameter></function>
    const xmlMatch = /^<function=([\w.:-]+)>([\s\S]*?)<\/function>$/u.exec(body);
    if (xmlMatch) {
      const name = xmlMatch[1]!;
      if (!allowed.has(name)) continue;
      const args: Record<string, unknown> = {};
      const paramPattern = /<parameter=([\w.-]+)>([\s\S]*?)<\/parameter>/gu;
      for (const p of xmlMatch[2]!.matchAll(paramPattern)) {
        args[p[1]!] = parseParameterValue(p[2]!);
      }
      recovered.push({
        function: { arguments: JSON.stringify(args), name },
        id: `recovered_${++index}`,
        type: 'function',
      });
      continue;
    }

    // Format 2: JSON {"name": "...", "arguments": {...}}
    if (body.startsWith('{') && body.endsWith('}')) {
      try {
        const parsed = JSON.parse(body) as { arguments?: unknown; name?: unknown };
        if (typeof parsed.name !== 'string' || !allowed.has(parsed.name)) continue;
        const rawArgs =
          typeof parsed.arguments === 'string'
            ? JSON.parse(parsed.arguments)
            : (parsed.arguments ?? {});
        if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) continue;
        recovered.push({
          function: { arguments: JSON.stringify(rawArgs), name: parsed.name },
          id: `recovered_${++index}`,
          type: 'function',
        });
      } catch {
        // Ignore malformed raw tool_call block.
      }
    }
  }

  return recovered;
}
