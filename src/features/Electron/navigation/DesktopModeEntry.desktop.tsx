import { Flexbox, Icon, Text } from '@lobehub/ui';
import { Button } from '@lobehub/ui/base-ui';
import { createStaticStyles, cssVar } from 'antd-style';
import { BotIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { selectActiveTabUrl } from '@/features/Electron/shell/activeTabUrl';
import NavItem from '@/features/NavPanel/components/NavItem';
import { PANABOT_PATH } from '@/features/PanaBot/path';
import { useElectronStore } from '@/store/electron';

import type { DesktopModeEntryProps } from './DesktopModeEntry';

const styles = createStaticStyles(({ css }) => ({
  option: css`
    justify-content: flex-start;

    width: 100%;
    height: auto;
    padding-block: 8px;
    padding-inline: 8px;

    text-align: start;
  `,
  icon: css`
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};
    background: ${cssVar.colorBgElevated};
  `,
}));

export default function DesktopModeEntry({ onSelect, placement = 'menu' }: DesktopModeEntryProps) {
  const { t, ready } = useTranslation('panabot');
  const active = useElectronStore((s) => selectActiveTabUrl(s)?.split(/[?#]/)[0] === PANABOT_PATH);
  const open = () => {
    onSelect?.();
    useElectronStore.getState().addTab(PANABOT_PATH, { title: t('title') });
  };
  if (!ready) return null;

  if (placement === 'sidebar')
    return (
      <NavItem
        active={active}
        aria-current={active ? 'page' : undefined}
        href={PANABOT_PATH}
        icon={BotIcon}
        title={t('title')}
        onClick={(event) => {
          event.preventDefault();
          open();
        }}
      />
    );

  return (
    <Button className={styles.option} role="menuitem" type="text" onClick={open}>
      <Flexbox horizontal align="center" gap={12}>
        <Flexbox align="center" className={styles.icon} height={32} justify="center" width={32}>
          <Icon icon={BotIcon} size={16} />
        </Flexbox>
        <Flexbox>
          <Text>{t('title')}</Text>
          <Text fontSize={12} type="secondary">
            {t('entry.description')}
          </Text>
        </Flexbox>
      </Flexbox>
    </Button>
  );
}
