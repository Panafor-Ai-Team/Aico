import {
  Block,
  Button,
  confirmModal,
  Empty,
  Flexbox,
  Icon,
  SearchBar,
  Text,
  toast,
} from '@lobehub/ui';
import { BotIcon, PlusIcon, SearchXIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { toastAicoError } from '@/business/client/resolveAicoErrorMessage';
import { CATEGORY_ICON } from '@/features/OrgWorkspace/categoryIcons';
import { orgStyles } from '@/features/OrgWorkspace/styles';
import { WorkspaceTabs } from '@/features/OrgWorkspace/WorkspaceTabs';
import { lambdaClient } from '@/libs/trpc/client';

import { AssistantCard, CategoryBadge } from './AssistantCard';
import { AccessDrawer, AssistantDrawer } from './AssistantDrawer';
import { DuplicateModal, TransferModal } from './AssistantModals';
import { ASSISTANT_TEMPLATES } from './Editor';
import type { Assistant, AssistantAction, LibraryProps, Template } from './types';

type DrawerState =
  | { kind: 'create' }
  | { kind: 'template'; template: Template }
  | { kind: 'edit'; id: string; source: string }
  | { kind: 'access'; id: string };

export const AssistantsPage = ({
  assignedIds,
  onChat,
  ...props
}: LibraryProps & {
  assignedIds: string[];
  onChat: (assistant: Assistant) => void;
}) => {
  const { t } = useTranslation('orgAssistants');
  const { t: tAico } = useTranslation('aico');
  const { library, orgId, refresh } = props;
  const { assistants } = library;
  const [tab, setTab] = useState<'list' | 'templates'>('list');
  const [query, setQuery] = useState('');
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const [transferId, setTransferId] = useState<string | null>(null);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const fresh = (id: string | null) => assistants.find((assistant) => assistant.id === id);
  const drawerAssistant = drawer && 'id' in drawer ? fresh(drawer.id) : undefined;
  const transfer = fresh(transferId);
  const duplicate = fresh(duplicateId);
  const text = query.trim().toLowerCase();
  const shown = assistants.filter((assistant) => assistant.name.toLowerCase().includes(text));
  const templateKeys = Object.keys(ASSISTANT_TEMPLATES) as Template[];

  const edit = async (assistant: Assistant) => {
    if (!assistant.settings) return;
    if (!assistant.hasSource) {
      setDrawer({ id: assistant.id, kind: 'edit', source: '' });
      return;
    }
    try {
      const source = await lambdaClient.organization.reviewOrgAssistantSource.mutate({
        orgId,
        id: assistant.id,
        version: assistant.version,
      });
      setDrawer({ id: assistant.id, kind: 'edit', source });
    } catch (error) {
      toastAicoError(error, tAico, 'workspace.saveFailed');
    }
  };

  const disable = (assistant: Assistant) => {
    confirmModal({
      cancelText: t('cancel'),
      content: t('disableConfirm', { name: assistant.name }),
      okButtonProps: { danger: true },
      okText: t('disable'),
      title: t('disable'),
      onOk: async () => {
        try {
          await lambdaClient.organization.changeOrgAssistant.mutate({
            id: assistant.id,
            kind: 'disable',
            orgId,
            version: assistant.version,
          });
        } catch (error) {
          toastAicoError(error, tAico, 'workspace.saveFailed');
          return;
        }
        toast.success(t('disabledToast', { name: assistant.name }));
        try {
          await refresh();
        } catch {
          toast.error(tAico('workspace.refreshFailed'));
        }
      },
    });
  };

  const act = (action: AssistantAction, assistant: Assistant) => {
    switch (action) {
      case 'chat': {
        onChat(assistant);
        break;
      }
      case 'edit': {
        void edit(assistant);
        break;
      }
      case 'access': {
        setDrawer({ id: assistant.id, kind: 'access' });
        break;
      }
      case 'duplicate': {
        setDuplicateId(assistant.id);
        break;
      }
      case 'transfer': {
        setTransferId(assistant.id);
        break;
      }
      case 'disable': {
        disable(assistant);
        break;
      }
    }
  };

  return (
    <Flexbox gap={12}>
      <WorkspaceTabs
        activeKey={tab}
        items={[
          { key: 'list', label: t('tabList') },
          { key: 'templates', label: t('tabTemplates') },
        ]}
        onChange={(key) => setTab(key === 'templates' ? 'templates' : 'list')}
      />
      <Flexbox
        horizontal
        align="center"
        gap={8}
        justify={tab === 'list' && assistants.length > 0 ? 'space-between' : 'flex-end'}
        wrap="wrap"
      >
        {tab === 'list' && assistants.length > 0 && (
          <div className={orgStyles.searchField}>
            <SearchBar
              allowClear
              aria-label={t('search')}
              placeholder={t('search')}
              value={query}
              onInputChange={setQuery}
            />
          </div>
        )}
        <Button icon={PlusIcon} variant="primary" onClick={() => setDrawer({ kind: 'create' })}>
          {t('create')}
        </Button>
      </Flexbox>
      {tab === 'templates' ? (
        <Flexbox gap={12}>
          <Text className={orgStyles.hint}>{t('templateHint')}</Text>
          <div className={orgStyles.cardGrid}>
            {templateKeys.map((key) => {
              const [category, instructions] = ASSISTANT_TEMPLATES[key];
              return (
                <Block gap={12} key={key} padding={16} variant="outlined">
                  <Flexbox horizontal align="center" gap={10}>
                    <span aria-hidden className={orgStyles.iconBox}>
                      <Icon icon={CATEGORY_ICON[category] ?? BotIcon} size={18} />
                    </span>
                    <Text strong as="h3" className={orgStyles.h3}>
                      {t(key)}
                    </Text>
                  </Flexbox>
                  <Text lineClamp={3} type="secondary">
                    {instructions}
                  </Text>
                  <CategoryBadge category={category} />
                  <Button
                    block
                    variant="secondary"
                    onClick={() => setDrawer({ kind: 'template', template: key })}
                  >
                    {t('useTemplate')}
                  </Button>
                </Block>
              );
            })}
          </div>
        </Flexbox>
      ) : !assistants.length ? (
        <Empty
          action={{ label: t('browse'), onClick: () => setTab('templates') }}
          description={t('emptyHint')}
          icon={BotIcon}
          title={t('empty')}
        />
      ) : shown.length ? (
        <div className={orgStyles.cardGrid}>
          {shown.map((assistant) => (
            <AssistantCard
              assigned={assignedIds.includes(assistant.id)}
              assistant={assistant}
              key={assistant.id}
              library={library}
              onAction={act}
            />
          ))}
        </div>
      ) : (
        <Empty description={t('noResultHint')} icon={SearchXIcon} title={t('noResult')} />
      )}
      {drawer?.kind === 'create' && <AssistantDrawer {...props} close={() => setDrawer(null)} />}
      {drawer?.kind === 'template' && (
        <AssistantDrawer
          {...props}
          close={() => setDrawer(null)}
          initialTemplate={drawer.template}
        />
      )}
      {drawer?.kind === 'edit' && drawerAssistant && (
        <AssistantDrawer
          {...props}
          assistant={drawerAssistant}
          close={() => setDrawer(null)}
          source={drawer.source}
        />
      )}
      {drawer?.kind === 'access' && drawerAssistant && (
        <AccessDrawer {...props} assistant={drawerAssistant} close={() => setDrawer(null)} />
      )}
      {transfer && (
        <TransferModal {...props} assistant={transfer} close={() => setTransferId(null)} />
      )}
      {duplicate && (
        <DuplicateModal {...props} assistant={duplicate} close={() => setDuplicateId(null)} />
      )}
    </Flexbox>
  );
};
