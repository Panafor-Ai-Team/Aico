import { expect, it } from 'vitest';

import { desktopToolsFromDriver } from './computer';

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
