'use client';

import { DEFAULT_PROVIDER, getLocalizedBrandingName } from '@lobechat/business-const';
import {
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionRoot,
  accordionStyles,
  AccordionTrigger,
  ActionIcon,
  ContextMenuTrigger,
  cx,
  type DropdownItem,
  Flexbox,
} from '@lobehub/ui';
import isEqual from 'fast-deep-equal';
import { ArrowDownUpIcon } from 'lucide-react';
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import SectionTitle, { useSectionTriggerStyle } from '@/features/NavPanel/components/SectionTitle';
import { useClientDataSWR } from '@/libs/swr';
import { lambdaClient } from '@/libs/trpc/client';
import { aiProviderSelectors } from '@/store/aiInfra';
import { useAiInfraStore } from '@/store/aiInfra/store';
import { useGlobalStore } from '@/store/global';
import { systemStatusSelectors } from '@/store/global/selectors';

import Actions from './Actions';
import All from './All';
import ProviderItem from './Item';
import SortProviderModal from './SortProviderModal';
import { SortType, useProviderDropdownMenu } from './useDropdownMenu';

interface ProviderSectionProps {
  action?: ReactNode;
  children: ReactNode;
  contextMenuItems: DropdownItem[];
  title: string;
  value: string;
}

const ProviderSection = ({
  action,
  children,
  contextMenuItems,
  title,
  value,
}: ProviderSectionProps) => {
  const sectionTriggerStyle = useSectionTriggerStyle();

  return (
    <AccordionItem value={value}>
      <ContextMenuTrigger items={contextMenuItems}>
        <AccordionHeader>
          <AccordionTrigger style={sectionTriggerStyle}>
            <SectionTitle>{title}</SectionTitle>
          </AccordionTrigger>
          {action && (
            <div
              className={cx(
                'accordion-action',
                accordionStyles.action,
                accordionStyles.actionBorderless,
              )}
            >
              {action}
            </div>
          )}
        </AccordionHeader>
      </ContextMenuTrigger>
      <AccordionPanel>
        <Flexbox gap={4} paddingBlock={1}>
          {children}
        </Flexbox>
      </AccordionPanel>
    </AccordionItem>
  );
};

const ProviderList = (props: {
  mobile?: boolean;
  onProviderSelect: (providerKey: string) => void;
}) => {
  const { onProviderSelect, mobile } = props;
  const { t, i18n } = useTranslation('modelProvider');
  const brandName = getLocalizedBrandingName(i18n.language);
  const [open, setOpen] = useState(false);

  const { data: managedStatus } = useClientDataSWR('aico-provider-status', () =>
    lambdaClient.aicoBilling.getManagedProviderStatus.query(),
  );
  // Fail-closed: hide BYOK catalog until API says unmanaged.
  const aicoManaged = managedStatus?.managed ?? true;

  // Accordion states - using array of active keys
  const [expandedKeys, setExpandedKeys] = useState<string[]>(['enabled', 'custom', 'disabled']);

  const [sortType, updateSystemStatus] = useGlobalStore((s) => [
    systemStatusSelectors.disabledModelProvidersSortType(s),
    s.updateSystemStatus,
  ]);

  const updateSortType = useCallback(
    (newSortType: SortType) => {
      updateSystemStatus({ disabledModelProvidersSortType: newSortType });
    },
    [updateSystemStatus],
  );

  const dropdownMenu = useProviderDropdownMenu({
    onSortChange: updateSortType,
    sortType: (sortType || SortType.Default) as SortType,
  });

  const enabledModelProviderList = useAiInfraStore(
    aiProviderSelectors.enabledAiProviderList,
    isEqual,
  );

  const disabledModelProviderList = useAiInfraStore(
    aiProviderSelectors.disabledAiProviderList,
    isEqual,
  );

  const disabledCustomProviderList = useAiInfraStore(
    aiProviderSelectors.disabledCustomAiProviderList,
    isEqual,
  );

  const brandEnabled = useMemo(() => {
    if (!aicoManaged) return enabledModelProviderList;
    const managedProvider = enabledModelProviderList.find((p) => p.id === DEFAULT_PROVIDER);
    if (managedProvider) {
      return [{ ...managedProvider, name: brandName }];
    }
    return [
      {
        enabled: true,
        id: DEFAULT_PROVIDER,
        name: brandName,
      } as (typeof enabledModelProviderList)[number],
    ];
  }, [aicoManaged, brandName, enabledModelProviderList]);

  // Sort model providers based on sort type
  const sortedDisabledProviders = useMemo(() => {
    const providers = [...disabledModelProviderList];
    const currentSortType = (sortType || SortType.Default) as SortType;
    switch (currentSortType) {
      case SortType.Alphabetical: {
        return providers.sort((a, b) => {
          const cmpDisplay = (a.name || a.id).localeCompare(b.name || b.id);
          if (cmpDisplay !== 0) return cmpDisplay;
          return a.id.localeCompare(b.id);
        });
      }
      case SortType.AlphabeticalDesc: {
        return providers.sort((a, b) => {
          const cmpDisplay = (b.name || a.id).localeCompare(a.name || b.id);
          if (cmpDisplay !== 0) return cmpDisplay;
          return b.id.localeCompare(a.id);
        });
      }
      case SortType.Default: {
        return providers;
      }
    }
  }, [disabledModelProviderList, sortType]);

  const canSortDisabled = disabledModelProviderList.length > 1;

  return (
    <Flexbox gap={4} paddingInline={4} style={{ paddingBottom: 32 }}>
      {!mobile && !aicoManaged && <All onClick={onProviderSelect} />}
      {open && (
        <SortProviderModal
          defaultItems={brandEnabled}
          open={open}
          onCancel={() => {
            setOpen(false);
          }}
        />
      )}
      <AccordionRoot
        indicatorPlacement="inline"
        value={expandedKeys}
        onValueChange={(keys) => setExpandedKeys(keys as string[])}
      >
        <ProviderSection
          contextMenuItems={[]}
          title={aicoManaged ? brandName : t('menu.list.enabled')}
          value="enabled"
          action={
            aicoManaged ? undefined : (
              <ActionIcon
                icon={ArrowDownUpIcon}
                size={'small'}
                title={t('menu.sort')}
                onClick={() => setOpen(true)}
              />
            )
          }
        >
          {brandEnabled.map((item) => (
            <ProviderItem {...item} key={item.id} onClick={onProviderSelect} />
          ))}
        </ProviderSection>

        {!aicoManaged && disabledCustomProviderList.length > 0 && (
          <ProviderSection contextMenuItems={[]} title={t('menu.list.custom')} value="custom">
            {disabledCustomProviderList.map((item) => (
              <ProviderItem {...item} key={item.id} onClick={onProviderSelect} />
            ))}
          </ProviderSection>
        )}

        {!aicoManaged && (
          <ProviderSection
            action={canSortDisabled ? <Actions dropdownMenu={dropdownMenu} /> : undefined}
            contextMenuItems={canSortDisabled ? dropdownMenu : []}
            title={t('menu.list.disabled')}
            value="disabled"
          >
            {sortedDisabledProviders.map((item) => (
              <ProviderItem {...item} key={item.id} onClick={onProviderSelect} />
            ))}
          </ProviderSection>
        )}
      </AccordionRoot>
    </Flexbox>
  );
};

export default ProviderList;
