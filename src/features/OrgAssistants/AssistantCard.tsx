import {
  ActionIcon,
  Block,
  type DropdownItem,
  DropdownMenu,
  Icon,
  Tag,
  Text,
  Tooltip,
} from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import {
  BadgeCheckIcon,
  BotIcon,
  CirclePowerIcon,
  CopyIcon,
  EllipsisIcon,
  KeyRoundIcon,
  MessageSquareIcon,
  PencilIcon,
  UserRoundCogIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { CATEGORY_ICON } from '@/features/OrgWorkspace/categoryIcons';
import { orgStyles } from '@/features/OrgWorkspace/styles';

import { type Assistant, type AssistantAction, type Library, memberLabel } from './types';

export const CategoryBadge = ({ category }: { category: Assistant['category'] }) => {
  const { t } = useTranslation('orgAssistants');
  const { t: tCategory } = useTranslation('orgReporting');
  return (
    <Tooltip title={t('autoCategory')}>
      <Tag icon={<Icon color={cssVar.colorSuccess} icon={BadgeCheckIcon} size={12} />} size="small">
        {tCategory(`category.${category}`, {
          defaultValue: tCategory('category.unknown'),
        })}
      </Tag>
    </Tooltip>
  );
};

export const AssistantCard = ({
  assistant,
  assigned,
  library,
  onAction,
}: {
  assistant: Assistant;
  assigned: boolean;
  library: Library;
  onAction: (action: AssistantAction, assistant: Assistant) => void;
}) => {
  const { t } = useTranslation('orgAssistants');
  const active = assistant.status === 'active';
  const canEdit = active && Boolean(assistant.settings);
  const canManageAccess =
    active &&
    (library.manager || Boolean(assistant.settings) || assistant.grants.some((g) => g.canRevoke));
  const editors = library.members.filter(
    (member) =>
      ['owner', 'admin'].includes(member.role) &&
      (member.id !== assistant.editorId || member.generation !== assistant.editorGeneration),
  );
  const creator = assistant.editorId
    ? library.members.find((member) => member.id === assistant.editorId)
    : undefined;
  const scopes = [
    ...new Set(
      assistant.grants.map((grant) => {
        if (grant.scope === 'organization') return t('everyone');
        if (grant.scope === 'team') {
          const team = library.teams.find((row) => row.id === grant.teamId);
          return t('team', { name: team?.name ?? grant.teamId ?? '' });
        }
        const member = library.members.find((row) => row.id === grant.memberId);
        return t('member', { name: member ? memberLabel(member) : (grant.memberId ?? '') });
      }),
    ),
  ];

  const items: DropdownItem[] = [];
  if (active && assigned) {
    items.push({
      icon: <Icon icon={MessageSquareIcon} />,
      key: 'chat',
      label: t('chat'),
      onClick: () => onAction('chat', assistant),
    });
  }
  if (active) {
    items.push({
      desc: canEdit ? undefined : t('editRule'),
      disabled: !canEdit,
      icon: <Icon icon={PencilIcon} />,
      key: 'edit',
      label: t('edit'),
      onClick: () => onAction('edit', assistant),
    });
    if (canManageAccess) {
      items.push({
        icon: <Icon icon={KeyRoundIcon} />,
        key: 'access',
        label: t('access'),
        onClick: () => onAction('access', assistant),
      });
    }
    items.push({
      desc: canEdit ? t('copyHint') : t('editRule'),
      disabled: !canEdit,
      icon: <Icon icon={CopyIcon} />,
      key: 'duplicate',
      label: t('duplicate'),
      onClick: () => onAction('duplicate', assistant),
    });
    if (library.owner && editors.length > 0) {
      items.push({
        icon: <Icon icon={UserRoundCogIcon} />,
        key: 'transfer',
        label: t('transfer'),
        onClick: () => onAction('transfer', assistant),
      });
    }
    if (library.manager || canEdit) {
      items.push(
        { type: 'divider' },
        {
          danger: true,
          icon: <Icon icon={CirclePowerIcon} />,
          key: 'disable',
          label: t('disable'),
          onClick: () => onAction('disable', assistant),
        },
      );
    }
  }

  return (
    <Block gap={12} padding={16} variant="outlined">
      <div
        style={{
          alignItems: 'flex-start',
          display: 'flex',
          gap: 12,
          justifyContent: 'space-between',
        }}
      >
        <div style={{ alignItems: 'center', display: 'flex', gap: 10, minWidth: 0 }}>
          <span aria-hidden className={orgStyles.iconBox}>
            <Icon icon={CATEGORY_ICON[assistant.category] ?? BotIcon} size={18} />
          </span>
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <Text ellipsis strong as="h3" className={orgStyles.h3}>
              {assistant.name}
            </Text>
            {creator && (
              <Text ellipsis className={orgStyles.hint}>
                {t('creator', { name: memberLabel(creator) })}
              </Text>
            )}
          </div>
        </div>
        <div style={{ alignItems: 'center', display: 'flex', flex: 'none', gap: 6 }}>
          <Tag color={active ? 'success' : undefined} size="small">
            {t(active ? 'active' : 'disabled')}
          </Tag>
          {items.length > 0 && (
            <DropdownMenu items={items} placement="bottomRight">
              <ActionIcon aria-label={t('more')} icon={EllipsisIcon} size="small" />
            </DropdownMenu>
          )}
        </div>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <CategoryBadge category={assistant.category} />
        {scopes.map((scope) => (
          <Tag key={scope} size="small">
            {scope}
          </Tag>
        ))}
        {assistant.hasSource && <Tag size="small">{t('hasSource')}</Tag>}
      </div>
    </Block>
  );
};
