import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { AssistantsPage } from './AssistantsPage';
import type { Library } from './types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (key: string) => key,
  }),
}));

vi.mock('@/libs/trpc/client', () => ({
  lambdaClient: {
    organization: {
      changeOrgAssistant: { mutate: vi.fn() },
      reviewOrgAssistantSource: { mutate: vi.fn() },
    },
  },
}));

const library = {
  assistants: [
    {
      category: 'sales_support',
      editorGeneration: 1,
      editorId: 'member-1',
      grants: [
        {
          canRevoke: true,
          generation: null,
          id: 'grant-1',
          memberId: null,
          scope: 'organization',
          teamId: null,
        },
      ],
      hasSource: true,
      id: 'assistant-1',
      name: 'Sales writer',
      settings: {
        category: 'sales_support',
        instructions: 'Write proposals.',
        model: 'gpt-4o-mini',
        name: 'Sales writer',
        template: null,
      },
      status: 'active',
      version: 1,
    },
    {
      category: 'hr',
      editorGeneration: null,
      editorId: null,
      grants: [],
      hasSource: false,
      id: 'assistant-2',
      name: 'Retired hr helper',
      settings: null,
      status: 'disabled',
      version: 1,
    },
  ],
  manager: true,
  members: [
    { generation: 1, id: 'member-1', name: 'Sara', role: 'owner', username: 'sara' },
    { generation: 1, id: 'member-2', name: 'Reza', role: 'admin', username: 'reza' },
  ],
  models: ['gpt-4o-mini'],
  owner: true,
  teams: [],
} as unknown as Library;

const props = {
  assignedIds: ['assistant-1'],
  library,
  onChat: vi.fn(),
  orgId: 'org-1',
  refresh: vi.fn(async () => undefined),
};

it('offers only allowed card actions and opens a template in the create drawer', async () => {
  render(<AssistantsPage {...props} />);

  expect(screen.getByText('Sales writer')).toBeInTheDocument();
  expect(screen.getByText('Retired hr helper')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'more' })).toHaveLength(1);

  fireEvent.click(screen.getByRole('button', { name: 'more' }));
  for (const label of ['chat', 'edit', 'access', 'duplicate', 'transfer', 'disable']) {
    expect(await screen.findByText(label)).toBeInTheDocument();
  }
  fireEvent.click(screen.getByText('chat'));
  expect(props.onChat).toHaveBeenCalledWith(expect.objectContaining({ id: 'assistant-1' }));

  fireEvent.click(screen.getByText('tabTemplates'));
  fireEvent.click(screen.getAllByRole('button', { name: 'useTemplate' })[0]!);

  expect((await screen.findAllByDisplayValue('sales')).length).toBeGreaterThan(1);
});

it('offers a blank create action for an empty library', () => {
  render(<AssistantsPage {...props} assignedIds={[]} library={{ ...library, assistants: [] }} />);

  expect(screen.getByRole('button', { name: 'browse' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'create' }));
  expect(screen.getByText('blank')).toBeInTheDocument();
});
