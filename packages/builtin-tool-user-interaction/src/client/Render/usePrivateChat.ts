import { useContext } from 'react';

import { contextSelectors, useConversationStore } from '@/features/Conversation/store';
import { ShareImageContext } from '@/features/ShareModal/ShareImage/ShareImageContext';
import { useUserStore } from '@/store/user';
import { authSelectors } from '@/store/user/selectors';

// Shared transcripts must never mount a viewer’s personal controls.
export function usePrivateChat() {
  const shared = useConversationStore(contextSelectors.isSharePage);
  const signedIn = useUserStore(authSelectors.isLogin);
  const exporting = useContext(ShareImageContext);
  return signedIn && !shared && !exporting;
}
