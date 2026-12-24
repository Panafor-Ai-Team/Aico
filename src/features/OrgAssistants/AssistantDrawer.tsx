import { Drawer, Flexbox, Select, Text } from '@lobehub/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Action } from '@/features/OrgWorkspace/Controls';
import { lambdaClient } from '@/libs/trpc/client';

import { Editor } from './Editor';
import {
  type Assistant,
  type Change,
  type LibraryProps,
  memberLabel,
  type Template,
} from './types';

export const AssistantDrawer = ({
  assistant,
  initialTemplate,
  source,
  library,
  orgId,
  refresh,
  close,
}: LibraryProps & {
  assistant?: Assistant;
  initialTemplate?: Template;
  source?: string;
  close: () => void;
}) => {
  const { t, i18n } = useTranslation('orgAssistants');
  return (
    <Drawer
      open
      maskClosable={false}
      placement={i18n.language.startsWith('fa') ? 'left' : 'right'}
      title={assistant ? t('editTitle') : t('create')}
      width={520}
      onClose={close}
    >
      <Editor
        assistant={assistant}
        close={close}
        initialTemplate={initialTemplate}
        library={library}
        orgId={orgId}
        refresh={refresh}
        source={source}
      />
    </Drawer>
  );
};

type Target = Extract<Change, { kind: 'assign' }>['target'];

export const AccessDrawer = ({
  assistant,
  library,
  orgId,
  refresh,
  close,
}: LibraryProps & { assistant: Assistant; close: () => void }) => {
  const { t, i18n } = useTranslation('orgAssistants');
  const [choice, choose] = useState('');
  const { id, name, version, settings, grants } = assistant;
  const base = { orgId, id, version };
  const targets: { label: string; target: Target; value: string }[] = [];
  if (library.manager) {
    targets.push({
      label: t('everyone'),
      target: { scope: 'organization' },
      value: 'organization',
    });
    for (const member of library.members)
      targets.push({
        label: t('member', { name: memberLabel(member) }),
        target: { generation: member.generation, memberId: member.id, scope: 'member' },
        value: 'member:' + member.id,
      });
  }
  for (const team of library.teams)
    targets.push({
      label: t('team', { name: team.name }),
      target: { scope: 'team', teamId: team.id },
      value: 'team:' + team.id,
    });
  const key = (grant: Assistant['grants'][number]) =>
    grant.scope === 'team'
      ? 'team:' + grant.teamId
      : grant.scope === 'member'
        ? 'member:' + grant.memberId
        : 'organization';
  const available = targets.filter(
    (option) =>
      !grants.some(
        (grant) =>
          key(grant) === option.value &&
          (option.target.scope !== 'member' || grant.generation === option.target.generation),
      ),
  );
  const selected = available.find((option) => option.value === choice);
  const change = lambdaClient.organization.changeOrgAssistant.mutate;
  return (
    <Drawer
      open
      maskClosable={false}
      placement={i18n.language.startsWith('fa') ? 'left' : 'right'}
      title={t('access')}
      width={520}
      onClose={close}
    >
      <Flexbox gap={16} style={{ paddingBottom: 16 }}>
        {assistant.hasSource && (library.manager || settings) && (
          <Action
            danger
            action={() => change({ ...base, kind: 'revokeSource' })}
            confirmation={t('revokeSourceConfirm')}
            refresh={refresh}
          >
            {t('revokeSource')}
          </Action>
        )}
        <Flexbox gap={8}>
          <Text strong>{t('grants')}</Text>
          {grants.length ? (
            grants.map((grant) => {
              const item = targets.find(
                (option) =>
                  option.value === key(grant) &&
                  (option.target.scope !== 'member' ||
                    option.target.generation === grant.generation),
              );
              const target = item?.label ?? grant.teamId ?? grant.memberId ?? '';
              return (
                <Flexbox
                  horizontal
                  align="center"
                  gap={8}
                  justify="space-between"
                  key={grant.id}
                  wrap="wrap"
                >
                  <Text>{target}</Text>
                  {grant.canRevoke && (
                    <Action
                      action={() => change({ ...base, kind: 'unassign', grantId: grant.id })}
                      confirmation={t('removeConfirm', { target })}
                      refresh={refresh}
                    >
                      {t('remove')}
                    </Action>
                  )}
                </Flexbox>
              );
            })
          ) : (
            <Text type="secondary">{t('noGrants')}</Text>
          )}
        </Flexbox>
        {(library.manager || settings) && available.length > 0 && (
          <Flexbox gap={8}>
            <Select
              showSearch
              label={t('target')}
              options={available.map(({ label, value }) => ({ label, value }))}
              value={choice || undefined}
              onChange={(value) => choose(typeof value === 'string' ? value : '')}
            />
            {selected && (
              <Action
                primary
                action={() => change({ ...base, kind: 'assign', target: selected.target })}
                confirmation={t('assignConfirm', { name, target: selected.label })}
                refresh={refresh}
                onSaved={() => choose('')}
              >
                {t('assign')}
              </Action>
            )}
          </Flexbox>
        )}
      </Flexbox>
    </Drawer>
  );
};
