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

export function useDesktopModeMenuItem(onSelect?: () => void) {
  const { t, ready } = useTranslation('panabot');
  if (!ready) return null;
  const title = t('title');
  return {
    description: t('entry.description'),
    icon: BotIcon,
    key: 'panabot',
    label: title,
    onClick: () => {
      onSelect?.();
      useElectronStore.getState().addTab(PANABOT_PATH, { title });
    },
  };
}

export default function DesktopModeEntry({ onSelect, placement = 'menu' }: DesktopModeEntryProps) {
  const active = useElectronStore((s) => isPanabotUrl(selectActiveTabUrl(s)));
  const item = useDesktopModeMenuItem(onSelect);
  if (!item) return null;

  if (placement === 'sidebar')
    return (
      <NavItem
        active={active}
        aria-current={active ? 'page' : undefined}
        href={PANABOT_PATH}
        icon={BotIcon}
        title={item.label}
        onClick={(event) => {
          event.preventDefault();
          item.onClick();
        }}
      />
    );

  return (
    <Button {...stylex.props(styles.option)} role="menuitem" type="text" onClick={item.onClick}>
      <Flexbox horizontal align="center" gap={12}>
        <Flexbox
          align="center"
          height={32}
          justify="center"
          width={32}
          {...stylex.props(styles.icon)}
        >
          <Icon icon={BotIcon} size={16} />
        </Flexbox>
        <Flexbox>
          <Text>{item.label}</Text>
          <Text fontSize={12} type="secondary">
            {item.description}
          </Text>
        </Flexbox>
      </Flexbox>
    </Button>
  );
}
