import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronDown, Wallet } from 'lucide-react';

import type { WorkspaceWallet } from '../contract';
import styles from './model-picker.module.css';

export interface WalletSelection {
  options: WorkspaceWallet[];
  select: (organizationId: string | null) => void;
  selected: WorkspaceWallet;
}

const key = (wallet: WorkspaceWallet) =>
  wallet.organizationId === null ? 'personal' : `organization/${wallet.organizationId}`;

export function WalletPicker({
  direction,
  label,
  options,
  select,
  selected,
}: WalletSelection & { direction: 'ltr' | 'rtl'; label: string }) {
  return (
    <DropdownMenu.Root dir={direction} modal={false}>
      <DropdownMenu.Trigger
        aria-label={`${label}, ${selected.label}`}
        className={`${styles.trigger} ${styles.walletTrigger}`}
        title={selected.label}
      >
        <Wallet aria-hidden className={styles.walletMark} />
        <bdi className={styles.triggerName}>{selected.label}</bdi>
        <ChevronDown aria-hidden className={styles.chevron} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="center"
          aria-label={label}
          className={`${styles.menu} ${styles.walletMenu} panabot-wallet-menu`}
          collisionPadding={12}
          sideOffset={8}
        >
          <DropdownMenu.RadioGroup value={key(selected)}>
            {options.map((option) => (
              <DropdownMenu.RadioItem
                className={styles.row}
                key={key(option)}
                value={key(option)}
                onSelect={() => select(option.organizationId)}
              >
                <Wallet aria-hidden className={styles.rowIcon} />
                <span className={styles.rowLabel}>
                  <bdi>{option.label}</bdi>
                </span>
                <DropdownMenu.ItemIndicator asChild>
                  <Check aria-hidden className={styles.rowIcon} />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
