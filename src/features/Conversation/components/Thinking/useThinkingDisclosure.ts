import { type ReactNode, useState } from 'react';

import { useAutoScroll } from '@/hooks/useAutoScroll';

export const useThinkingDisclosure = (
  content: ReactNode,
  thinking?: boolean,
  onOpenChange?: (open: boolean) => void,
) => {
  const [showDetail, setShowDetail] = useState(false);

  const { ref, handleScroll } = useAutoScroll<HTMLDivElement>({
    deps: [content, showDetail],
    enabled: !!thinking && showDetail,
    threshold: 120,
  });

  const handleValueChange = (keys: unknown[]) => {
    const open = keys.length > 0;
    setShowDetail(open);
    onOpenChange?.(open);
  };

  return { handleScroll, handleValueChange, ref, showDetail };
};
