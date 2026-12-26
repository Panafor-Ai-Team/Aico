import { Icon } from '@lobehub/ui';
import { PanelLeftOpen } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useNavLayout } from '@/hooks/useNavLayout';

import { MobileNavDrawerContext } from '../MobileDrawerContext';

export function OrgHoverPanel({
  children,
  styles,
  width,
}: {
  children: ReactNode;
  styles: Record<'rail' | 'trigger' | 'flyout', string>;
  width: number;
}) {
  const { t } = useTranslation('hotkey');
  const { topNavItems } = useNavLayout();
  const [open, setOpen] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !host.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  return (
    <div
      className={styles.rail}
      ref={host}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          close();
        }
      }}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setOpen(true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse' && !host.current?.querySelector(':focus-visible'))
          setOpen(false);
      }}
    >
      <button
        aria-controls={id}
        aria-expanded={open}
        aria-label={t('toggleLeftPanel.title')}
        className={styles.trigger}
        ref={trigger}
        type="button"
        onClick={() => setOpen(true)}
      >
        <Icon icon={PanelLeftOpen} size={19} />
        {topNavItems
          .filter((item) => !item.hidden)
          .map((item) => (
            <Icon icon={item.icon} key={item.key} size={18} />
          ))}
      </button>
      <div className={styles.flyout} id={id} inert={!open} style={{ width }}>
        <MobileNavDrawerContext value={close}>{children}</MobileNavDrawerContext>
      </div>
    </div>
  );
}
