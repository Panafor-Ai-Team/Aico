'use client';

import { useAicoPanelContainerProps } from '@/features/AicoPanels';
import { OrgAdminMembers } from '@/features/OrgAdmin';
import SettingContainer from '@/features/Setting/SettingContainer';
import AicoAntdCompatProvider from '@/libs/aicoCompat/AicoAntdCompatProvider';

const OrgMembersPage = () => {
  const containerProps = useAicoPanelContainerProps(960);

  return (
    <AicoAntdCompatProvider>
      <SettingContainer {...containerProps}>
        <OrgAdminMembers />
      </SettingContainer>
    </AicoAntdCompatProvider>
  );
};

export default OrgMembersPage;
