import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronDown, Wallet } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';

import type { WorkspaceWallet } from '../contract';
import styles from './model-picker.module.css';
import type { PickerCopy } from './types';

export interface WalletSelection {
  disabled?: boolean;
  focusOnMount?: boolean;
  loading: boolean;
  options: WorkspaceWallet[];
  refresh: () => void;
  select: (organizationId: string | null) => void;
  selected: WorkspaceWallet;
}

const key = (wallet: WorkspaceWallet) =>
  wallet.organizationId === null ? 'personal' : `organization/${wallet.organizationId}`;

type Balance = NonNullable<WorkspaceWallet['balance']>;
const amountLabel = ({ amount, unit }: Balance) => (unit === 'usd' ? amount : amount + ' π');

function WalletAmount({ balance }: { balance: Balance }) {
  return (
    <bdi data-wallet-balance className={styles.walletAmount} dir="ltr" title={amountLabel(balance)}>
      <span>{balance.amount}</span>
      {balance.unit === 'pi' && (
        <img alt="" draggable={false} height={14} src="./assets/pi-token.webp" width={14} />
      )}
    </bdi>
  );
}

export function WalletPicker({
  copy,
  direction,
  disabled,
  focusOnMount,
  loading,
  options,
  refresh,
  select,
  selected,
}: WalletSelection & { copy: PickerCopy; direction: 'ltr' | 'rtl' }) {
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (focusOnMount) trigger.current?.focus({ preventScroll: true });
  }, [focusOnMount]);
  const status = (balance: WorkspaceWallet['balance']) =>
    balance?.updating
      ? copy.walletBalanceUpdating
      : balance?.stale
        ? copy.walletLastKnown
        : undefined;
  const description = ({ balance }: WorkspaceWallet) =>
    balance
      ? [amountLabel(balance), status(balance)].filter(Boolean).join(' · ')
      : loading
        ? copy.walletBalanceLoading
        : copy.walletBalanceUnavailable;
  return (
    <DropdownMenu.Root dir={direction} modal={false} onOpenChange={(open) => open && refresh()}>
      <DropdownMenu.Trigger
        aria-description={description(selected)}
        aria-label={`${copy.wallet}, ${selected.label}`}
        className={`${styles.trigger} ${styles.walletTrigger}`}
        disabled={disabled}
        ref={trigger}
        title={[selected.label, description(selected)].join(' · ')}
      >
        {!selected.balance && <Wallet aria-hidden className={styles.walletMark} />}
        <bdi data-wallet-name className={styles.triggerName}>
          {selected.label}
        </bdi>
        {selected.balance && <WalletAmount balance={selected.balance} />}
        <ChevronDown aria-hidden className={styles.chevron} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="center"
          aria-label={copy.wallet}
          className={`${styles.menu} ${styles.walletMenu} panabot-wallet-menu`}
          collisionPadding={12}
          sideOffset={8}
        >
          <DropdownMenu.RadioGroup value={key(selected)}>
            {options.map((option) => (
              <DropdownMenu.RadioItem
                aria-description={description(option)}
                aria-label={option.label}
                className={styles.row}
                key={key(option)}
                textValue={option.label}
                value={key(option)}
                onSelect={() => select(option.organizationId)}
              >
                <Wallet aria-hidden className={styles.rowIcon} />
                <span className={`${styles.rowLabel} ${styles.walletLabel}`}>
                  <bdi data-wallet-name className={styles.triggerName} title={option.label}>
                    {option.label}
                  </bdi>
                </span>
                {option.balance && <WalletAmount balance={option.balance} />}
                <span aria-hidden className={styles.walletCheckSlot}>
                  <DropdownMenu.ItemIndicator asChild>
                    <Check size={14} />
                  </DropdownMenu.ItemIndicator>
                </span>
                {(!option.balance || status(option.balance)) && (
                  <span aria-hidden className={styles.walletBalance}>
                    {option.balance ? status(option.balance) : description(option)}
                  </span>
                )}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
