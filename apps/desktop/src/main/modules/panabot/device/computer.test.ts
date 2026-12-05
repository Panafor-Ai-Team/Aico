import { expect, it } from 'vitest';

import { desktopToolsFromDriver, supportsDesktopControl } from './computer';

it('reads the Windows daemon tool list and restricts it to interactive GUI actions', () => {
  const schema = {
    type: 'object',
    properties: {
      pid: { type: 'integer' },
      screenshot_out_file: { type: 'string' },
      session: { type: 'string' },
    },
  };
  const list = {
    tools: ['get_window_state', 'list_windows', 'click', 'type_text', 'run_command'].map(
      (name) => ({ name, description: name, input_schema: schema }),
    ),
  };
  const tools = desktopToolsFromDriver(list);
  expect(tools.map((tool) => tool.function.name)).toEqual([
    'desktop_get_window_state',
    'desktop_list_windows',
    'desktop_click',
    'desktop_type_text',
  ]);
  expect(tools[0].function.parameters.properties).toEqual({ pid: { type: 'integer' } });
  expect(() => desktopToolsFromDriver({ tools: [] })).toThrow('PANABOT_COMPUTER_UNAVAILABLE');
});

it('offers control on supported Windows and Linux setups with a graphical session', () => {
  expect(supportsDesktopControl('win32', 'x64', {})).toBe(true);
  expect(supportsDesktopControl('linux', 'x64', { DISPLAY: ':7' })).toBe(true);
  expect(supportsDesktopControl('linux', 'arm64', { WAYLAND_DISPLAY: 'wayland-0' })).toBe(true);
  expect(supportsDesktopControl('linux', 'x64', {})).toBe(false);
  expect(supportsDesktopControl('darwin', 'arm64', {})).toBe(false);
});

it('keeps input delivery mode internal when foreground input is required', () => {
  const tools = ['list_windows', 'get_window_state', 'click', 'type_text'].map((name) => ({
    input_schema: { properties: { delivery_mode: { type: 'string' } } },
    name,
  }));
  expect(desktopToolsFromDriver({ tools }, true)[2].function.parameters.properties).toEqual({});
  expect(desktopToolsFromDriver({ tools })[2].function.parameters.properties).toEqual({
    delivery_mode: { type: 'string' },
  });
});
