'use client';

import { Button, Flexbox, Modal, RadioGroup, Text, toast } from '@lobehub/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { toastAicoError } from '@/business/client/resolveAicoErrorMessage';
import { lambdaClient } from '@/libs/trpc/client';

interface Team {
  id: string;
  name: string;
}

interface Props {
  onArchived: () => Promise<void>;
  orgId: string;
  team: Team;
  teams: Team[];
}

export const ArchiveTeamButton = ({ onArchived, orgId, team, teams }: Props) => {
  const { t } = useTranslation(['aico', 'common']);
  const [open, setOpen] = useState(false);
  const [destination, select] = useState<string>();
  const [saving, setSaving] = useState(false);
  const choices = teams.filter(({ id }) => id !== team.id);
  const target = choices.find(({ id }) => id === destination);
  const archive = async () => {
    if (!target || saving) return;
    setSaving(true);
    try {
      await lambdaClient.organization.archiveTeam.mutate({
        destinationTeamId: target.id,
        orgId,
        teamId: team.id,
      });
    } catch (error) {
      toastAicoError(error, t, 'org.archiveFailed');
      return;
    } finally {
      setSaving(false);
    }
    setOpen(false);
    toast.success(t('org.archived'));
    try {
      await onArchived();
    } catch {
      toast.error(t('org.archiveRefreshFailed'));
    }
  };
  return (
    <>
      <Button
        disabled={!choices.length}
        size="small"
        type="text"
        onClick={() => {
          select(undefined);
          setOpen(true);
        }}
      >
        {t('org.archive')}
      </Button>
      <Modal
        cancelText={t('cancel', { ns: 'common' })}
        confirmLoading={saving}
        maskClosable={false}
        okButtonProps={{ disabled: !target || saving }}
        okText={t('org.archive')}
        open={open}
        title={t('org.archiveTitle', { name: team.name })}
        onCancel={() => !saving && setOpen(false)}
        onOk={archive}
      >
        <Flexbox gap={12}>
          <Text>{t('org.archiveEffect')}</Text>
          <RadioGroup
            disabled={saving}
            horizontal={false}
            label={t('org.archiveDestination')}
            options={choices.map(({ id, name }) => ({ label: name, value: id }))}
            style={{ maxHeight: '32dvh', overflowY: 'auto', overflowWrap: 'anywhere' }}
            value={target?.id ?? ''}
            onChange={select}
          />
        </Flexbox>
      </Modal>
    </>
  );
};
