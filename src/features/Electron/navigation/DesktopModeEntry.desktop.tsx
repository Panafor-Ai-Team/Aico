import { Button, Flexbox, Icon, Text } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { BotIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { selectActiveTabUrl } from '@/features/Electron/shell/activeTabUrl';
import NavItem from '@/features/NavPanel/components/NavItem';
import { isPanabotUrl, PANABOT_PATH } from '@/features/PanaBot/path';
import { useElectronStore } from '@/store/electron';

import type { DesktopModeEntryProps } from './DesktopModeEntry';

const styles = stylex.create({
  icon: {
    backgroundColor: cssVar.colorBgElevated,
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: cssVar.borderRadius,
    borderStyle: 'solid',
    borderWidth: 1,
  },
  option: {
    height: 'auto',
    justifyContent: 'flex-start',
    paddingBlock: 8,
    paddingInline: 8,
    textAlign: 'start',
    width: '100%',
  },
});

export default function DesktopModeEntry({ onSelect, placement = 'menu' }: DesktopModeEntryProps) {
  const { t, ready } = useTranslation('panabot');
  const active = useElectronStore((s) => isPanabotUrl(selectActiveTabUrl(s)));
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
    <Button {...stylex.props(styles.option)} role="menuitem" type="text" onClick={open}>
      <Flexbox horizontal align="center" gap={12}>
        <Flexbox align="center" height={32} justify="center" width={32} {...stylex.props(styles.icon)}>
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
