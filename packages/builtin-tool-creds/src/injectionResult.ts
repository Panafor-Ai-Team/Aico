/** Only credential names and injection status may be persisted in tool messages. */
export function injectionResult(
  keys: string[],
  result: { notFound?: string[]; unsupportedInSandbox?: string[] },
) {
  const notFound = result.notFound || [];
  const unsupportedInSandbox = result.unsupportedInSandbox || [];

  // Build response content
  const injectedKeys = keys.filter((k) => !notFound.includes(k));
  let content = '';

  if (injectedKeys.length > 0) {
    content = `Credentials injected successfully: ${injectedKeys.join(', ')}.`;
  }

  if (notFound.length > 0) {
    content += ` Not found: ${notFound.join(', ')}. Please configure them in Settings > Credentials.`;
  }

  if (unsupportedInSandbox.length > 0) {
    content += ` Not supported in sandbox: ${unsupportedInSandbox.join(', ')}.`;
  }

  return {
    content: content.trim(),
    state: {
      injected: injectedKeys,
      notFound,
      success: notFound.length === 0,
      unsupportedInSandbox,
    },
    success: true,
  };
}
