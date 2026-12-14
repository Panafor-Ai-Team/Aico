import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { QueuedMessage } from '@/store/chat/slices/operation/types';
import { useChatStore } from '@/store/chat/store';
import { messageMapKey } from '@/store/chat/utils/messageMapKey';

import QueueTray from './QueueTray';

const context = { agentId: 'agt-1', topicId: 'tpc-1' };
const key = messageMapKey(context);

vi.mock('../hooks/useConversationResourceAccess', () => ({
  useConversationResourceAccess: () => ({ canUseResource: true }),
}));

const editController = {
  isEmpty: true,
  getDocument: vi.fn(),
  setDocument: vi.fn(),
  focus: vi.fn(),
};
vi.mock('../store', () => ({
  useConversationStore: (selector: (s: unknown) => unknown) =>
    selector({ context, editor: editController }),
}));

const serverQueued = (patch: Partial<QueuedMessage> = {}): QueuedMessage => ({
  content: 'next step please',
  createdAt: 1,
  id: 'q1',
  interruptMode: 'soft',
  serverDelivery: 'server',
  serverRequest: { agentId: 'agt-1', appContext: { topicId: 'tpc-1' }, prompt: 'next' },
  ...patch,
});

const setQueue = (messages: QueuedMessage[]) =>
  act(() => {
    useChatStore.setState({ queuedMessages: { [key]: messages } });
  });

const actionLabels = ['inputQueue.edit', 'inputQueue.sendNow', 'inputQueue.delete'];

describe('QueueTray', () => {
  beforeEach(() => {
    editController.isEmpty = true;
    editController.setDocument.mockClear();
    useChatStore.setState(useChatStore.getInitialState());
  });

  it('leaves the draft and queue untouched if the editor already contains work', async () => {
    setQueue([serverQueued()]);
    editController.isEmpty = false;
    editController.getDocument.mockReturnValue({ root: { children: [{ text: 'unsent draft' }] } });
    const withdrawQueuedMessage = vi.fn().mockResolvedValue(true);
    useChatStore.setState({ withdrawQueuedMessage });
    render(<QueueTray />);
    await act(async () => screen.getByLabelText('inputQueue.edit').click());
    expect(withdrawQueuedMessage).not.toHaveBeenCalled();
    expect(editController.setDocument).not.toHaveBeenCalled();
  });

  it('edits the withdrawn message when the draft remains empty', async () => {
    setQueue([serverQueued()]);
    editController.getDocument.mockReturnValue('');
    useChatStore.setState({ withdrawQueuedMessage: async () => true });
    render(<QueueTray />);
    await act(async () => screen.getByLabelText('inputQueue.edit').click());
    expect(editController.setDocument).toHaveBeenCalledWith('markdown', 'next step please');
  });

  it('preserves new typing and restores the withdrawn item to the local queue', async () => {
    const item = serverQueued();
    setQueue([item]);
    editController.getDocument.mockReturnValue('first');
    useChatStore.setState({
      withdrawQueuedMessage: async () => {
        useChatStore.setState({ queuedMessages: {} });
        editController.getDocument.mockReturnValue('later');
        return true;
      },
    });
    render(<QueueTray />);
    await act(async () => screen.getByLabelText('inputQueue.edit').click());
    expect(editController.setDocument).not.toHaveBeenCalled();
    const restored = useChatStore.getState().queuedMessages[key][0];
    expect(restored.content).toBe(item.content);
    expect(restored.serverDelivery).toBeUndefined();
  });
  // ROOT CAUSE:
  //
  // A follow-up a live run already took (typed into a Claude Code session the
  // agent had not read yet) kept the waiting caption and its actions; each
  // click answered "Already sent to the agent" while the row stayed.
  //
  // Before: the row ignored the server's `delivering` state.
  // After: it says it is with the agent and offers nothing until given back.
  it('shows a follow-up a run already took as with the agent, without actions', () => {
    setQueue([serverQueued({ serverDelivering: true })]);
    render(<QueueTray />);

    expect(screen.getAllByText('inputQueue.deliveringHint').length).toBeGreaterThan(0);
    expect(screen.queryByText('inputQueue.steerHint')).toBeNull();
    for (const label of actionLabels) expect(screen.queryByLabelText(label)).toBeNull();
  });

  it('keeps the delivery status visible when the selected wallet changes', () => {
    setQueue([
      serverQueued({
        aicoBilling: { source: 'organization', organizationId: 'prior' },
        serverDelivering: true,
      }),
    ]);
    render(<QueueTray />);
    expect(screen.queryByText('inputQueue.walletChanged')).toBeNull();
    expect(screen.getAllByText('inputQueue.deliveringHint').length).toBeGreaterThan(0);
    expect(screen.queryByLabelText('inputQueue.edit')).toBeNull();
  });

  it('offers the actions again once the server gives it back', () => {
    setQueue([serverQueued({ serverDelivering: true })]);
    render(<QueueTray />);

    setQueue([serverQueued()]);

    expect(screen.getAllByText('inputQueue.steerHint').length).toBeGreaterThan(0);
    expect(screen.queryByText('inputQueue.deliveringHint')).toBeNull();
    for (const label of actionLabels) expect(screen.getByLabelText(label)).toBeTruthy();
  });

  it('counts only waiting rows in the merged hint and keeps their actions', () => {
    setQueue([serverQueued({ serverDelivering: true }), serverQueued({ id: 'q2' })]);
    render(<QueueTray />);

    // One waiting row: it sends on its own, not merged with the delivering one.
    expect(screen.getAllByText('inputQueue.steerHint').length).toBeGreaterThan(0);
    expect(screen.queryByText('inputQueue.steerMergeHint')).toBeNull();
    for (const label of actionLabels) expect(screen.getAllByLabelText(label)).toHaveLength(1);
  });
});
