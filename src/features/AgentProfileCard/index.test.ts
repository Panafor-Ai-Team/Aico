// @vitest-environment happy-dom
import { DEFAULT_PANACHAT_LOGO_URL } from '@lobechat/const';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import AgentProfileCard from './index';

describe('AgentProfileCard', () => {
  it.each([
    { avatar: DEFAULT_PANACHAT_LOGO_URL, label: 'PanaChat brand mark' },
    { avatar: '🤖', label: 'emoji avatar' },
    { avatar: 'https://example.com/agent.png', label: 'custom image avatar' },
    { avatar: 'agent-avatar:rocket:cyan', label: 'generated character avatar' },
  ])('renders the $label without a frame border', ({ avatar }) => {
    const html = renderToStaticMarkup(
      createElement(AgentProfileCard, {
        agentId: 'agt_test',
        avatar,
        title: 'Pana AI',
      }),
    );

    expect(html).not.toContain('border:');
    expect(html).not.toContain('border-width');
  });
});
