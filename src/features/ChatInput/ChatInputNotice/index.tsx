'use client';

import { memo } from 'react';

import { ChatInputNoticeContent } from './Content';
import { useAutoSwitchUnavailableModel } from './useAutoSwitchUnavailableModel';
import { useChatInputNotices } from './useChatInputNotice';

const ChatInputNotice = memo(() => {
  const notices = useChatInputNotices();
  useAutoSwitchUnavailableModel();

  return <ChatInputNoticeContent notices={notices} />;
});

ChatInputNotice.displayName = 'ChatInputNotice';

export default ChatInputNotice;
