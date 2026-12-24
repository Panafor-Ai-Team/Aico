import { Flexbox, Input, Modal, Select, Text, toast } from '@lobehub/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { toastAicoError } from '@/business/client/resolveAicoErrorMessage';
import { lambdaClient } from '@/libs/trpc/client';

import { type Assistant, type LibraryProps, memberLabel } from './types';

const useActions = () => {
  const { t } = useTranslation('orgAssistants');
  const { t: tAico } = useTranslation('aico');
  return {
    t,
    refreshFailed: () => toast.error(tAico('workspace.refreshFailed')),
    saveFailed: (error: unknown) => toastAicoError(error, tAico, 'workspace.saveFailed'),
  };
};

export const DuplicateModal = ({
  assistant,
  orgId,
  refresh,
  close,
}: LibraryProps & { assistant: Assistant; close: () => void }) => {
  const { t, refreshFailed, saveFailed } = useActions();
  const [name, setName] = useState(() => t('copyName', { name: assistant.name }).slice(0, 100));
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await lambdaClient.organization.changeOrgAssistant.mutate({
        orgId,
        id: assistant.id,
        version: assistant.version,
        kind: 'duplicate',
        name: trimmed,
      });
    } catch (error) {
      saveFailed(error);
      setSaving(false);
      return;
    }
    setSaving(false);
    close();
    toast.success(t('duplicatedToast'));
    try {
      await refresh();
    } catch {
      refreshFailed();
    }
  };
  return (
    <Modal
      open
      cancelText={t('cancel')}
      confirmLoading={saving}
      maskClosable={false}
      okButtonProps={{ disabled: !name.trim() || saving }}
      okText={t('duplicate')}
      title={t('duplicate')}
      onCancel={() => !saving && close()}
      onOk={() => void submit()}
    >
      <Flexbox gap={12}>
        <Text type="secondary">{t('copyHint')}</Text>
        <Flexbox gap={6}>
          <Text>{t('name')}</Text>
          <Input maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
        </Flexbox>
      </Flexbox>
    </Modal>
  );
};

export const TransferModal = ({
  assistant,
  library,
  orgId,
  refresh,
  close,
}: LibraryProps & { assistant: Assistant; close: () => void }) => {
  const { t, refreshFailed, saveFailed } = useActions();
  const [editorId, setEditorId] = useState('');
  const [saving, setSaving] = useState(false);
  const editors = library.members.filter(
    (member) =>
      ['owner', 'admin'].includes(member.role) &&
      (member.id !== assistant.editorId || member.generation !== assistant.editorGeneration),
  );
  const next = editors.find((member) => member.id === editorId);
  const submit = async () => {
    if (!next || saving) return;
    setSaving(true);
    try {
      await lambdaClient.organization.changeOrgAssistant.mutate({
        orgId,
        id: assistant.id,
        version: assistant.version,
        kind: 'transfer',
        editorId: next.id,
        generation: next.generation,
      });
    } catch (error) {
      saveFailed(error);
      setSaving(false);
      return;
    }
    setSaving(false);
    close();
    toast.success(t('transferredToast', { name: memberLabel(next) }));
    try {
      await refresh();
    } catch {
      refreshFailed();
    }
  };
  return (
    <Modal
      open
      cancelText={t('cancel')}
      confirmLoading={saving}
      maskClosable={false}
      okButtonProps={{ disabled: !next || saving }}
      okText={t('transfer')}
      title={t('transferTitle', { name: assistant.name })}
      onCancel={() => !saving && close()}
      onOk={() => void submit()}
    >
      <Flexbox gap={12}>
        <Text>{t('transferHint')}</Text>
        <Select
          showSearch
          label={t('editor')}
          value={editorId || undefined}
          options={editors.map((member) => ({
            label: memberLabel(member),
            value: member.id,
          }))}
          onChange={(value) => setEditorId(typeof value === 'string' ? value : '')}
        />
      </Flexbox>
    </Modal>
  );
};
