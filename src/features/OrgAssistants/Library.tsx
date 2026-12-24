import {
  Block,
  Button,
  Empty,
  Flexbox,
  Icon,
  Input,
  SearchBar,
  Select,
  Tag,
  Text,
} from '@lobehub/ui';
import { BotIcon, PlusIcon, SearchXIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { CATEGORY_ICON } from '@/features/OrgWorkspace/categoryIcons';
import { Action, Panel } from '@/features/OrgWorkspace/Controls';
import { orgStyles } from '@/features/OrgWorkspace/styles';
import { lambdaClient } from '@/libs/trpc/client';

import { Editor } from './Editor';
import type { Assistant, Change, LibraryProps } from './types';

const label = (member: LibraryProps['library']['members'][number]) =>
  member.name || member.username || member.id;
type Target = Extract<Change, { kind: 'assign' }>['target'];
const Manage = ({ assistant, ...props }: LibraryProps & { assistant: Assistant }) => {
  const { library, orgId, refresh } = props;
  const { t } = useTranslation('orgAssistants');
  const [choice, choose] = useState('');
  const [editorId, setEditor] = useState('');
  const [copy, setCopy] = useState('');
  const [editing, edit] = useState<string | null>(null);
  const { id, name, version, settings, grants } = assistant;
  const base = { orgId, id, version };
  const targets: { value: string; label: string; target: Target }[] = [];
  if (library.manager) {
    targets.push({
      value: 'organization',
      label: t('everyone'),
      target: { scope: 'organization' },
    });
    for (const m of library.members)
      targets.push({
        value: 'member:' + m.id,
        label: t('member', { name: label(m) }),
        target: { scope: 'member', memberId: m.id, generation: m.generation },
      });
  }
  for (const team of library.teams)
    targets.push({
      value: 'team:' + team.id,
      label: t('team', { name: team.name }),
      target: { scope: 'team', teamId: team.id },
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
        (g) =>
          key(g) === option.value &&
          (option.target.scope !== 'member' || g.generation === option.target.generation),
      ),
  );
  const selected = available.find((o) => o.value === choice);
  const editors = library.members.filter(
    (m) =>
      ['owner', 'admin'].includes(m.role) &&
      (m.id !== assistant.editorId || m.generation !== assistant.editorGeneration),
  );
  const next = editors.find((m) => m.id === editorId);
  const change = lambdaClient.organization.changeOrgAssistant.mutate;
  if (assistant.status !== 'active') return <Text type="secondary">{t('disabled')}</Text>;
  if (editing !== null && settings)
    return <Editor {...props} assistant={assistant} close={() => edit(null)} source={editing} />;
  return (
    <Flexbox gap={16}>
      {settings && (
        <Flexbox align="start">
          {assistant.hasSource ? (
            <Action
              action={async () =>
                edit(await lambdaClient.organization.reviewOrgAssistantSource.mutate(base))
              }
            >
              {t('reviewSource')}
            </Action>
          ) : (
            <Button onClick={() => edit('')}>{t('edit')}</Button>
          )}
        </Flexbox>
      )}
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
      {grants.map((g) => {
        const item = targets.find(
          (o) =>
            o.value === key(g) &&
            (o.target.scope !== 'member' || o.target.generation === g.generation),
        );
        const target = item?.label ?? g.teamId ?? g.memberId ?? '';
        return (
          <Flexbox horizontal align="center" gap={8} justify="space-between" key={g.id} wrap="wrap">
            <Text>{target}</Text>
            {g.canRevoke && (
              <Action
                action={() => change({ ...base, kind: 'unassign', grantId: g.id })}
                confirmation={t('removeConfirm', { target })}
                refresh={refresh}
              >
                {t('remove')}
              </Action>
            )}
          </Flexbox>
        );
      })}
      {(library.manager || settings) && available.length > 0 && (
        <Flexbox gap={8}>
          <Select
            showSearch
            label={t('target')}
            options={available}
            value={choice || undefined}
            onChange={(v) => choose(typeof v === 'string' ? v : '')}
          />
          {selected && (
            <Action
              primary
              action={() => change({ ...base, kind: 'assign', target: selected.target })}
              confirmation={t('assignConfirm', { target: selected.label, name })}
              refresh={refresh}
            >
              {t('assign')}
            </Action>
          )}
        </Flexbox>
      )}
      {settings && (
        <details>
          <summary>{t('duplicate')}</summary>
          <Flexbox gap={8}>
            <Text type="secondary">{t('copyHint')}</Text>
            <label>
              {t('name')}
              <Input maxLength={100} value={copy} onChange={(e) => setCopy(e.target.value)} />
            </label>
            <Action
              action={() => change({ ...base, kind: 'duplicate', name: copy })}
              disabled={!copy.trim()}
              refresh={refresh}
              onSaved={() => setCopy('')}
            >
              {t('duplicate')}
            </Action>
          </Flexbox>
        </details>
      )}
      {library.owner && editors.length > 0 && (
        <details>
          <summary>{t('transfer')}</summary>
          <Flexbox gap={8}>
            <Select
              showSearch
              label={t('editor')}
              options={editors.map((m) => ({ label: label(m), value: m.id }))}
              value={editorId || undefined}
              onChange={(v) => setEditor(typeof v === 'string' ? v : '')}
            />
            {next && (
              <Action
                confirmation={t('transferConfirm', { name: label(next) })}
                refresh={refresh}
                action={() =>
                  change({
                    ...base,
                    kind: 'transfer',
                    editorId: next.id,
                    generation: next.generation,
                  })
                }
              >
                {t('transfer')}
              </Action>
            )}
          </Flexbox>
        </details>
      )}
      {(library.manager || settings) && (
        <Action
          danger
          action={() => change({ ...base, kind: 'disable' })}
          confirmation={t('disableConfirm', { name })}
          refresh={refresh}
        >
          {t('disable')}
        </Action>
      )}
    </Flexbox>
  );
};

const AssistantCard = ({
  assistant,
  library,
  selected,
  onSelect,
}: {
  assistant: Assistant;
  library: LibraryProps['library'];
  onSelect: (id: string) => void;
  selected: boolean;
}) => {
  const { t } = useTranslation('orgAssistants');
  const { t: tCategory } = useTranslation('orgReporting');
  const active = assistant.status === 'active';
  const canManage =
    library.manager || Boolean(assistant.settings) || assistant.grants.some((g) => g.canRevoke);
  const scopes = [
    ...new Set(
      assistant.grants.map((grant) => {
        if (grant.scope === 'organization') return t('everyone');
        if (grant.scope === 'team') {
          const team = library.teams.find((row) => row.id === grant.teamId);
          return t('team', { name: team?.name ?? grant.teamId ?? '' });
        }
        const member = library.members.find((row) => row.id === grant.memberId);
        return t('member', { name: member ? label(member) : (grant.memberId ?? '') });
      }),
    ),
  ];
  return (
    <Block
      aria-pressed={canManage ? selected : undefined}
      clickable={canManage}
      gap={12}
      padding={16}
      role={canManage ? 'button' : undefined}
      tabIndex={canManage ? 0 : undefined}
      variant={selected ? 'filled' : 'outlined'}
      onClick={() => canManage && onSelect(assistant.id)}
      onKeyDown={(event) => {
        if (!canManage || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        onSelect(assistant.id);
      }}
    >
      <Flexbox horizontal align="start" gap={8} justify="space-between">
        <Flexbox horizontal align="center" gap={10} style={{ minWidth: 0 }}>
          <span aria-hidden className={orgStyles.iconBox}>
            <Icon icon={CATEGORY_ICON[assistant.category] ?? BotIcon} size={18} />
          </span>
          <Text strong as="h3" className={orgStyles.h3}>
            {assistant.name}
          </Text>
        </Flexbox>
        <Tag color={active ? 'success' : undefined} size="small">
          {t(active ? 'active' : 'disabled')}
        </Tag>
      </Flexbox>
      <Flexbox horizontal align="center" gap={6} wrap="wrap">
        <Tag size="small">
          {tCategory(`category.${assistant.category}`, {
            defaultValue: tCategory('category.unknown'),
          })}
        </Tag>
        {scopes.map((scope) => (
          <Tag key={scope} size="small">
            {scope}
          </Tag>
        ))}
      </Flexbox>
    </Block>
  );
};

export const Library = (props: LibraryProps) => {
  const { t } = useTranslation('orgAssistants');
  const [adding, add] = useState(false);
  const [selected, select] = useState('');
  const [query, setQuery] = useState('');
  const { assistants } = props.library;
  const row = assistants.find((a) => a.id === selected);
  const text = query.trim().toLowerCase();
  const shown = assistants.filter((a) => a.name.toLowerCase().includes(text));
  return (
    <Panel title={t('library')}>
      {adding ? (
        <Editor {...props} close={() => add(false)} />
      ) : (
        <>
          <Flexbox horizontal align="center" gap={8} wrap="wrap">
            <Flexbox flex={1} style={{ minWidth: 200 }}>
              <SearchBar
                allowClear
                aria-label={t('search')}
                placeholder={t('search')}
                value={query}
                onInputChange={setQuery}
              />
            </Flexbox>
            <Button icon={PlusIcon} variant="primary" onClick={() => add(true)}>
              {t('create')}
            </Button>
          </Flexbox>
          {shown.length > 0 ? (
            <div className={orgStyles.cardGrid}>
              {shown.map((assistant) => (
                <AssistantCard
                  assistant={assistant}
                  key={assistant.id}
                  library={props.library}
                  selected={assistant.id === selected}
                  onSelect={select}
                />
              ))}
            </div>
          ) : assistants.length > 0 ? (
            <Empty icon={SearchXIcon} title={t('noResult')} />
          ) : null}
          {row && (
            <Block gap={12} padding={16} variant="filled">
              <Manage
                {...props}
                assistant={row}
                key={JSON.stringify([row.id, row.version, !!row.settings])}
              />
            </Block>
          )}
        </>
      )}
    </Panel>
  );
};
