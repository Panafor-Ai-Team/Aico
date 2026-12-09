'use client';

import PanaBotPage from '@/features/PanaBot';
import AicoAntdCompatProvider from '@/libs/aicoCompat/AicoAntdCompatProvider';

const PanaBotRoute = () => (
  <AicoAntdCompatProvider>
    <PanaBotPage />
  </AicoAntdCompatProvider>
);

export default PanaBotRoute;
