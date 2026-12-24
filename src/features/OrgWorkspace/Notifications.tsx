import { ActionIcon, Badge, Flexbox, Popover, Text } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { BellIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { localDate, openRequest, reportLink, workspacePath } from './policy';
import { useOrgSeen } from './seen';
import type { Workspace } from './types';

const noticeKinds = [
  'request',
  'approved',
  'cancelled',
  'rejected',
  'escalated',
  'unfunded',
  'removed',
  'assigned',
  'reportWeekly',
  'reportMonthly',
  'reportBalance',
] as const;

const styles = stylex.create({
  body: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    maxHeight: 360,
    overflowY: 'auto',
    paddingBlock: 8,
  },
  header: {
    borderBottomColor: cssVar.colorBorderSecondary,
    borderBottomStyle: 'solid',
    borderBottomWidth: 1,
    paddingBottom: 10,
  },
  item: {
    borderBottomColor: cssVar.colorBorderSecondary,
    borderBottomStyle: 'solid',
    borderBottomWidth: 1,
    paddingBlock: 8,
  },
  itemLast: {
    borderBottomWidth: 0,
  },
  panel: {
    maxWidth: 'calc(100vw - 24px)',
    width: 360,
  },
  pendingBanner: {
    backgroundColor: cssVar.colorFillTertiary,
    borderRadius: cssVar.borderRadius,
    paddingBlock: 8,
    paddingInline: 10,
  },
});

export const NotificationBell = ({
  data,
  orgId,
  search,
}: {
  data: Workspace;
  orgId: string;
  search: string;
}) => {
  const { t, i18n } = useTranslation('aico');
  const { markNoticesSeen, unreadNoticeCount } = useOrgSeen();
  const [open, setOpen] = useState(false);
  const isRtl = /^(fa|ar)(-|$)/i.test(i18n.language);
  const pendingCount = data.requests.filter(
    (row) => (data.manager || row.orgMemberId !== data.id) && openRequest(row),
  ).length;
  const totalBadge = unreadNoticeCount;

  const content = (
    <div {...stylex.props(styles.panel)}>
      <Flexbox
        horizontal
        align="center"
        gap={8}
        justify="space-between"
        {...stylex.props(styles.header)}
      >
        <Text strong>{t('workspace.inbox')}</Text>
        {data.notices.length > 0 && (
          <Text fontSize={12} type="secondary">
            {data.notices.length.toLocaleString(i18n.language)}
          </Text>
        )}
      </Flexbox>

      {pendingCount > 0 && (data.manager || data.managedTeamIds.length > 0) && (
        <div {...stylex.props(styles.pendingBanner)}>
          <Link to={workspacePath(orgId, 'finance', search)} onClick={() => setOpen(false)}>
            {t('workspace.pending', { count: pendingCount })}
          </Link>
        </div>
      )}

      <div {...stylex.props(styles.body)}>
        {data.notices.length === 0 ? (
          <Text role="status" style={{ paddingBlock: 16, textAlign: 'center' }} type="secondary">
            {t('workspace.emptyInbox')}
          </Text>
        ) : (
          data.notices.map((notice, index) => {
            const kind = noticeKinds.find((key) => notice.kind === key);
            const target =
              data.manager &&
              data.reportingEnabled &&
              reportLink(orgId, notice.kind, notice.reportEnd);
            const label = kind ? t(`workspace.notice.${kind}`) : t('workspace.activity');
            const isLast = index === data.notices.length - 1;
            return (
              <Flexbox
                gap={4}
                key={notice.id}
                {...stylex.props(styles.item, isLast && styles.itemLast)}
              >
                {target ? (
                  <Link to={target} onClick={() => setOpen(false)}>
                    {label}
                  </Link>
                ) : (
                  <Text fontSize={13}>{label}</Text>
                )}
                <Text fontSize={11} type="secondary">
                  {localDate(notice.createdAt, i18n.language)}
                </Text>
              </Flexbox>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <Badge count={totalBadge} size="small">
      <Popover
        arrow={false}
        content={content}
        open={open}
        placement={isRtl ? 'bottomLeft' : 'bottomRight'}
        trigger="click"
        onOpenChange={(next) => {
          setOpen(next);
          if (next && unreadNoticeCount > 0) markNoticesSeen();
        }}
      >
        <ActionIcon
          aria-label={t('workspace.inbox')}
          icon={BellIcon}
          size="small"
          title={t('workspace.inbox')}
        />
      </Popover>
    </Badge>
  );
};
