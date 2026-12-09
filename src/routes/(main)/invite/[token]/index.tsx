'use client';

import { AcceptOrgInvite } from '@/features/OrgAdmin';
import SettingContainer from '@/features/Setting/SettingContainer';
import AicoAntdCompatProvider from '@/libs/aicoCompat/AicoAntdCompatProvider';

const InviteTokenPage = () => (
  <AicoAntdCompatProvider>
    <SettingContainer
      flex={1}
      maxWidth={960}
      paddingBlock={'24px 48px'}
      paddingInline={24}
      style={{ minHeight: 0 }}
    >
      <AcceptOrgInvite />
    </SettingContainer>
  </AicoAntdCompatProvider>
);

export default InviteTokenPage;
