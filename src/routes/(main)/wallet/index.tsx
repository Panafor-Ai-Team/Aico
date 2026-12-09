'use client';

import { useAicoPanelContainerProps } from '@/features/AicoPanels';
import AicoWallet from '@/features/AicoWallet';
import SettingContainer from '@/features/Setting/SettingContainer';
import AicoAntdCompatProvider from '@/libs/aicoCompat/AicoAntdCompatProvider';

const WalletPage = () => {
  const containerProps = useAicoPanelContainerProps(960);

  return (
    <AicoAntdCompatProvider>
      <SettingContainer {...containerProps}>
        <AicoWallet />
      </SettingContainer>
    </AicoAntdCompatProvider>
  );
};

export default WalletPage;
