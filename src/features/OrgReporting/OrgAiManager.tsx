import {
  ActionIcon,
  Block,
  Button,
  confirmModal,
  Drawer,
  DropdownMenu,
  Flexbox,
  Icon,
  Input,
  List,
  Skeleton,
  Tag,
  Text,
  TextArea,
  Tooltip,
} from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import {
  CalendarDaysIcon,
  ChevronDownIcon,
  LockIcon,
  MessagesSquareIcon,
  PlusIcon,
  QuoteIcon,
  SendHorizontalIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import { toastAicoError } from '@/business/client/resolveAicoErrorMessage';
import { SkeletonBar } from '@/components/Skeleton';
import { Failure } from '@/features/OrgWorkspace/Controls';
import { type CreditUnit, workspacePath } from '@/features/OrgWorkspace/policy';
import { orgStyles } from '@/features/OrgWorkspace/styles';
import type { WorkspaceProps } from '@/features/OrgWorkspace/types';
import {
  type ManagerTool,
  orgReportingService as service,
  type ReportQuery,
  type ReportScope,
} from '@/services/orgReporting';

import { type ReportProps, type ReportRange, useReportRange } from './DateRange';
import { localDay, relativeTime } from './dates';
import { ManagerProposal } from './ManagerProposal';
import { OrgRecommendations } from './OrgRecommendations';
import { ReportView } from './ReportView';
import { useFetchReport } from './useFetchReport';

const styles = stylex.create({
  shell: {
    display: 'flex',
    gap: 12,
    height: 'max(520px, calc(100dvh - 240px))',
    minWidth: 0,
  },
  aside: {
    display: {
      '@media (min-width: 768px)': 'flex',
      'default': 'none',
    },
    flexDirection: 'column',
    flexShrink: 0,
    gap: 8,
    overflowY: 'auto',
    width: 216,
  },
  panel: {
    display: 'flex',
    flex: '1',
    flexDirection: 'column',
    minWidth: 0,
    overflow: 'hidden',
  },
  header: {
    borderBottomColor: cssVar.colorBorderSecondary,
    borderBottomStyle: 'solid',
    borderBottomWidth: 1,
    paddingBlock: 8,
    paddingInline: 12,
  },
  historyButton: {
    display: {
      '@media (min-width: 768px)': 'none',
      'default': 'inline-flex',
    },
    marginInlineStart: 'auto',
  },
  customDates: {
    borderBottomColor: cssVar.colorBorderSecondary,
    borderBottomStyle: 'solid',
    borderBottomWidth: 1,
    paddingBlock: 8,
    paddingInline: 12,
  },
  scroller: {
    display: 'flex',
    flex: '1',
    flexDirection: 'column',
    gap: 24,
    minHeight: 0,
    overflowY: 'auto',
    padding: 16,
  },
  historyPanel: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    minHeight: 0,
  },
  message: {
    alignItems: 'flex-start',
    display: 'flex',
    gap: 12,
    minWidth: 0,
  },
  avatar: {
    alignItems: 'center',
    backgroundColor: cssVar.colorFillSecondary,
    borderRadius: 9999,
    display: 'inline-flex',
    flexShrink: 0,
    height: 28,
    justifyContent: 'center',
    marginBlockStart: 2,
    width: 28,
  },
  welcomeAvatar: {
    alignItems: 'center',
    backgroundColor: cssVar.colorFillSecondary,
    borderRadius: 9999,
    display: 'inline-flex',
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  body: {
    display: 'flex',
    flex: '1',
    flexDirection: 'column',
    gap: 12,
    minWidth: 0,
  },
  userRow: {
    display: 'flex',
    justifyContent: 'flex-end',
  },
  userBubble: {
    maxWidth: '85%',
    paddingBlock: 8,
    paddingInline: 14,
  },
  welcome: {
    alignItems: 'center',
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
    marginBlock: 'auto',
    marginInline: 'auto',
    maxWidth: 520,
    paddingBlock: 24,
    textAlign: 'center',
  },
  welcomeText: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  prompts: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
  },
  composer: {
    borderTopColor: cssVar.colorBorderSecondary,
    borderTopStyle: 'solid',
    borderTopWidth: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: 12,
  },
  inputWrap: {
    flex: '1',
    minWidth: 0,
  },
});

const tools: ManagerTool[] = [
  'summary',
  'trend',
  'topics',
  'assistants',
  'members',
  'recommendations',
];

type HistoryItem = Awaited<ReturnType<typeof service.history>>[number];
type ManagerProps = ReportProps & {
  workspace: WorkspaceProps;
  orgWide?: boolean;
  teams?: { id: string; name: string }[];
};

const switchTeam = (
  params: URLSearchParams,
  setParams: ReturnType<typeof useSearchParams>[1],
  teamId?: string,
) => {
  const next = new URLSearchParams(params);
  if (teamId) next.set('teamId', teamId);
  else next.delete('teamId');
  next.delete('tool');
  setParams(next);
};

const ContextPill = ({
  orgWide,
  teamId,
  teams,
}: {
  orgWide: boolean;
  teamId?: string;
  teams: { id: string; name: string }[];
}) => {
  const { t } = useTranslation('orgReporting');
  const [params, setParams] = useSearchParams();
  const team = teamId ? teams.find((item) => item.id === teamId) : undefined;
  const label = team
    ? t('manager.context.team', { team: team.name })
    : orgWide
      ? t('manager.context.org')
      : teams.length === 1
        ? t('manager.context.team', { team: teams[0].name })
        : t('manager.context.allTeams');
  const changeTeam = (next?: string) => switchTeam(params, setParams, next);

  if (!orgWide)
    return (
      <Tooltip title={t('manager.context.locked')}>
        <Tag icon={<Icon icon={LockIcon} size={12} />} shape="round" size="large">
          {label}
        </Tag>
      </Tooltip>
    );

  return (
    <Flexbox horizontal align="center" gap={4}>
      <DropdownMenu
        placement="bottomLeft"
        items={[
          { key: 'org', label: t('manager.context.org'), onClick: () => changeTeam() },
          { type: 'divider' },
          ...teams.map((item) => ({
            key: item.id,
            label: item.name,
            onClick: () => changeTeam(item.id),
          })),
        ]}
      >
        <Button
          icon={<Icon icon={ChevronDownIcon} size={14} />}
          iconPosition="end"
          shape="round"
          size="small"
          variant="secondary"
        >
          {label}
        </Button>
      </DropdownMenu>
      {teamId && (
        <ActionIcon
          icon={XIcon}
          size="small"
          title={t('manager.context.reset')}
          onClick={() => changeTeam()}
        />
      )}
    </Flexbox>
  );
};

const RangeMenu = ({ range }: { range: ReportRange }) => {
  const { i18n, t } = useTranslation('orgReporting');
  return (
    <DropdownMenu
      placement="bottomLeft"
      items={[
        ...range.presets.map((preset) => ({
          key: preset.preset,
          label: t(`date.${preset.preset}`),
          onClick: () => {
            range.setShowCustom(false);
            range.select(preset.from, preset.to);
          },
        })),
        { type: 'divider' },
        {
          key: 'custom',
          label: t('manager.customRange'),
          onClick: () => range.setShowCustom(true),
        },
      ]}
    >
      <Button
        icon={<Icon icon={CalendarDaysIcon} size={14} />}
        size="small"
        title={t('manager.range')}
        variant="secondary"
      >
        {localDay(range.from, i18n.language)} – {localDay(range.to, i18n.language)}
      </Button>
    </DropdownMenu>
  );
};

const ManagerHeader = ({
  onHistory,
  orgWide,
  range,
  teamId,
  teams,
}: {
  onHistory?: () => void;
  orgWide: boolean;
  range: ReportRange;
  teamId?: string;
  teams: { id: string; name: string }[];
}) => {
  const { t } = useTranslation('orgReporting');
  const matchesPreset = range.matchesPreset;
  return (
    <>
      <Flexbox horizontal align="center" gap={8} wrap="wrap" {...stylex.props(styles.header)}>
        <ContextPill orgWide={orgWide} teamId={teamId} teams={teams} />
        <RangeMenu range={range} />
        {onHistory && (
          <span {...stylex.props(styles.historyButton)}>
            <Button
              icon={<Icon icon={MessagesSquareIcon} size={15} />}
              size="small"
              variant="ghost"
              onClick={onHistory}
            >
              {t('manager.history')}
            </Button>
          </span>
        )}
      </Flexbox>
      {(range.showCustom || !matchesPreset) && (
        <Flexbox horizontal align="end" gap={12} wrap="wrap" {...stylex.props(styles.customDates)}>
          <div className={orgStyles.dateField}>
            <Input
              className={orgStyles.ltrInput}
              dir="ltr"
              label={t('date.from')}
              type="date"
              value={range.from}
              onChange={(event) => range.select(event.target.value, range.to)}
            />
          </div>
          <div className={orgStyles.dateField}>
            <Input
              className={orgStyles.ltrInput}
              dir="ltr"
              label={t('date.to')}
              type="date"
              value={range.to}
              onChange={(event) => range.select(range.from, event.target.value)}
            />
          </div>
        </Flexbox>
      )}
    </>
  );
};

const HistoryPanel = ({
  activeId,
  busy,
  data,
  error,
  onDelete,
  onNew,
  onPick,
  onRetry,
}: {
  activeId?: string;
  busy: boolean;
  data?: HistoryItem[];
  error: boolean;
  onDelete: (item: HistoryItem) => void;
  onNew: () => void;
  onPick: (item: HistoryItem) => void;
  onRetry: () => Promise<unknown>;
}) => {
  const { i18n, t } = useTranslation('orgReporting');
  return (
    <div {...stylex.props(styles.historyPanel)}>
      <Button block disabled={busy} icon={<Icon icon={PlusIcon} size={15} />} onClick={onNew}>
        {t('manager.new')}
      </Button>
      <span className={orgStyles.hint} style={{ paddingInline: 8, paddingTop: 8 }}>
        {t('manager.history')}
      </span>
      {error ? (
        <Failure retry={onRetry} />
      ) : !data ? (
        <SkeletonBar height={40} width={180} />
      ) : data.length === 0 ? (
        <p className={orgStyles.hint} style={{ paddingInline: 8 }}>
          {t('manager.empty')}
        </p>
      ) : (
        <List
          compact
          selectable
          activeKey={activeId ?? null}
          items={data.map((item) => ({
            actions: (
              <ActionIcon
                icon={Trash2Icon}
                size="small"
                title={t('manager.delete')}
                onClick={(event) => {
                  event.stopPropagation();
                  onDelete(item);
                }}
              />
            ),
            description: relativeTime(item.createdAt, i18n.language),
            key: item.id,
            label: t(`prompt.${item.tool}`),
          }))}
          onClick={({ key }) => {
            if (busy) return;
            const item = data.find((row) => row.id === key);
            if (item) onPick(item);
          }}
        />
      )}
    </div>
  );
};

const ManagerSession = ({
  workspace,
  orgId,
  orgWide,
  range,
  teamId,
  teams,
  unit,
}: {
  orgId: string;
  orgWide: boolean;
  range: ReportRange;
  teamId?: string;
  teams: { id: string; name: string }[];
  unit?: CreditUnit;
  workspace: WorkspaceProps;
}) => {
  const { t } = useTranslation('orgReporting');
  const { t: tAico } = useTranslation('aico');
  const [searchParams] = useSearchParams();
  const { from, to } = range;
  const query = useMemo<ReportQuery>(
    () => (teamId ? { from, orgId, teamId, to } : { from, orgId, to }),
    [from, orgId, teamId, to],
  );
  const scope = useMemo<ReportScope>(
    () => (teamId ? { orgId, teamId } : { orgId }),
    [orgId, teamId],
  );
  const { i18n } = useTranslation('orgReporting');
  const managed = workspace.data.aiManagerChatEnabled;
  const minLength = managed ? 1 : 2;
  const maxLength = managed ? 8000 : 400;
  const [question, setQuestion] = useState(() => {
    const tool = searchParams.get('tool') as ManagerTool;
    return (searchParams.get('q') ?? (tools.includes(tool) ? t(`prompt.${tool}`) : '')).slice(
      0,
      maxLength,
    );
  });
  const [selected, setSelected] = useState<{
    id: string;
    narrative?: Awaited<ReturnType<typeof service.askReport>>['narrative'];
  }>();
  // Keep free text in memory only. History persists scoped report references.
  type Turn = Awaited<ReturnType<typeof service.ask>> & { question: string; applied?: boolean };
  const [turns, setTurns] = useState(() => new Map<string, Turn>());
  const [asked, setAsked] = useState<string>();
  const [busy, setBusy] = useState<ManagerTool | 'question'>();
  const [failure, setFailure] = useState<'unsupported' | 'failed' | 'limit'>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const { data, error, revalidate } = useFetchReport('history', service.history, scope);

  // A tool result is only renderable while its thread is still in the
  // server-authorized history for these exact filters. Reread on every open.
  const active = data?.find(
    (item) => item.id === selected?.id && item.from === from && item.to === to,
  );

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [active?.id, busy]);

  const ask = async (tool?: ManagerTool) => {
    if (busy) return;
    const text = tool ? t(`prompt.${tool}`) : question.trim();
    if (!tool && text.length < minLength) return;
    setBusy(tool ?? 'question');
    setFailure(undefined);
    setSelected(undefined);
    setAsked(text);
    try {
      if (!managed) {
        const report = await service.askReport({
          query,
          threadId: active?.threadId,
          ...(tool ? { tool } : { question: text }),
        });
        await revalidate();
        setSelected({ id: report.answerId, narrative: report.narrative });
        if (!tool) setQuestion('');
        return;
      }
      const result = await service.ask({
        tool,
        question: text,
        language: i18n.language,
        unit,
        history: active
          ? data
              ?.filter((item) => item.threadId === active.threadId)
              .flatMap((item) => {
                const turn = turns.get(item.id);
                return turn ? [{ question: turn.question, reply: turn.reply }] : [];
              })
              .slice(0, 4)
              .reverse()
          : undefined,
        query,
        threadId: active?.threadId,
      });
      await revalidate();
      setTurns(
        (previous) =>
          new Map([
            ...Array.from(previous).slice(-29),
            [result.answerId, { ...result, question: text }],
          ]),
      );
      setSelected({ id: result.answerId });
      if (!tool) setQuestion('');
    } catch (cause) {
      setSelected(undefined);
      const error = cause as { message?: string; data?: { code?: string } };
      setFailure(
        error?.message === 'MANAGER_QUESTION_UNSUPPORTED'
          ? 'unsupported'
          : error?.data?.code === 'TOO_MANY_REQUESTS'
            ? 'limit'
            : 'failed',
      );
    } finally {
      setBusy(undefined);
    }
  };

  const newChat = () => {
    if (busy) return;
    setSelected(undefined);
    setAsked(undefined);
    setFailure(undefined);
  };

  const open = (item: HistoryItem) => {
    if (busy) return;
    setFailure(undefined);
    setAsked(undefined);
    setSelected({ id: item.id });
    if (item.from !== from || item.to !== to) range.select(item.from, item.to);
  };

  const remove = (item: HistoryItem) => {
    confirmModal({
      cancelText: tAico('org.sweep.cancel'),
      content: t('manager.confirm'),
      okText: t('manager.delete'),
      onOk: async () => {
        try {
          await service.forget({ ...scope, threadId: item.threadId });
          setTurns(
            (previous) =>
              new Map([...previous].filter(([, entry]) => entry.threadId !== item.threadId)),
          );
          if (active?.threadId === item.threadId) {
            setSelected(undefined);
            setAsked(undefined);
          }
          await revalidate();
        } catch (cause) {
          toastAicoError(cause, tAico, 'workspace.saveFailed');
        }
      },
      title: t('manager.delete'),
    });
  };

  const renderHistory = (close?: () => void) => (
    <HistoryPanel
      activeId={active?.id}
      busy={Boolean(busy)}
      data={data}
      error={Boolean(error)}
      onDelete={remove}
      onRetry={revalidate}
      onNew={() => {
        newChat();
        close?.();
      }}
      onPick={(item) => {
        open(item);
        close?.();
      }}
    />
  );

  const sourceParams = active
    ? new URLSearchParams({
        from: active.from,
        to: active.to,
        ...(scope.teamId ? { teamId: scope.teamId } : {}),
      })
    : undefined;
  const source =
    active && sourceParams
      ? workspacePath(
          orgId,
          active.tool === 'recommendations' ? 'finance' : 'overview',
          sourceParams.toString(),
        )
      : '';
  const sourceTo =
    active?.tool === 'recommendations' && source ? `${source}&financeTab=recommendations` : source;

  const turn = active ? turns.get(active.id) : undefined;
  const questionText = turn?.question ?? asked;
  const bubble = questionText ? (
    <div {...stylex.props(styles.userRow)}>
      <Block variant="filled" {...stylex.props(styles.userBubble)}>
        <Text dir="auto">{questionText}</Text>
      </Block>
    </div>
  ) : null;

  const avatar = (
    <span aria-hidden {...stylex.props(styles.avatar)}>
      <Icon icon={SparklesIcon} size={15} />
    </span>
  );

  return (
    <div {...stylex.props(styles.shell)}>
      <aside {...stylex.props(styles.aside)}>{renderHistory()}</aside>

      <Block variant="outlined" {...stylex.props(styles.panel)}>
        <ManagerHeader
          orgWide={orgWide}
          range={range}
          teamId={teamId}
          teams={teams}
          onHistory={() => setHistoryOpen(true)}
        />

        <div {...stylex.props(styles.scroller)} ref={scroller}>
          {error ? (
            <Failure retry={revalidate} />
          ) : !data ? (
            <SkeletonBar height={80} width={240} />
          ) : active ? (
            <>
              {bubble}
              <div {...stylex.props(styles.message)}>
                {avatar}
                <div {...stylex.props(styles.body)}>
                  {turn ? (
                    <>
                      <div dir="auto" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                        {turn.reply}
                      </div>
                      {turn.applied && <Text role="status">{t('manager.applied')}</Text>}
                      {turn.action && (
                        <ManagerProposal
                          action={turn.action}
                          key={active.id}
                          unit={unit}
                          workspace={workspace}
                          onDone={(applied) => {
                            setTurns((previous) =>
                              new Map(previous).set(active.id, { ...turn, action: null, applied }),
                            );
                            if (applied) void workspace.refresh().catch(() => undefined);
                          }}
                        />
                      )}
                    </>
                  ) : (
                    <Text strong fontSize={16}>
                      {t(`prompt.${active.tool}`)}
                    </Text>
                  )}
                  {selected?.narrative && (
                    <Text>{t(`manager.narrative.${selected.narrative}`)}</Text>
                  )}
                  {active.tool === 'recommendations' ? (
                    <OrgRecommendations {...scope} answerId={active.id} />
                  ) : (
                    <ReportView
                      answerId={active.id}
                      citation={active.revision}
                      query={query}
                      tool={active.tool}
                      unit={unit}
                    />
                  )}
                  <Flexbox horizontal align="center" gap={8} wrap="wrap">
                    <Tag icon={<Icon icon={QuoteIcon} size={12} />} size="small">
                      {t('manager.cite', { revision: active.revision.slice(0, 12) })}
                    </Tag>
                    <Link to={sourceTo}>{t('manager.source')}</Link>
                  </Flexbox>
                </div>
              </div>
            </>
          ) : busy ? (
            <>
              {bubble}
              <div aria-busy {...stylex.props(styles.message)}>
                {avatar}
                <div {...stylex.props(styles.body)}>
                  <span className={orgStyles.hint}>{t('manager.thinking')}</span>
                  <Skeleton lines={3} type="text" />
                </div>
              </div>
            </>
          ) : failure ? (
            <>
              {bubble}
              <div {...stylex.props(styles.message)}>
                {avatar}
                <div {...stylex.props(styles.body)}>
                  <Text role="alert" type="danger">
                    {t(
                      managed && failure === 'failed'
                        ? 'manager.chat.failed'
                        : `manager.${failure}`,
                    )}
                  </Text>
                </div>
              </div>
            </>
          ) : (
            <div {...stylex.props(styles.welcome)}>
              <span aria-hidden {...stylex.props(styles.welcomeAvatar)}>
                <Icon icon={SparklesIcon} size={20} />
              </span>
              <div {...stylex.props(styles.welcomeText)}>
                <h2 className={orgStyles.h2}>{t('manager.welcome')}</h2>
                <p className={orgStyles.hint}>
                  {t(managed ? 'manager.chat.hint' : 'manager.hint')}
                </p>
              </div>
              <div {...stylex.props(styles.prompts)}>
                {tools.map((tool) => (
                  <Button
                    disabled={Boolean(busy)}
                    key={tool}
                    size="small"
                    variant="secondary"
                    onClick={() => void ask(tool)}
                  >
                    {t(`prompt.${tool}`)}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>

        <form
          {...stylex.props(styles.composer)}
          onSubmit={(event) => {
            event.preventDefault();
            if (question.trim().length >= minLength) void ask();
          }}
        >
          <Flexbox horizontal align="end" gap={8}>
            <div {...stylex.props(styles.inputWrap)}>
              <TextArea
                aria-label={t(managed ? 'manager.chat.question' : 'manager.question')}
                autoSize={{ maxRows: 5, minRows: 1 }}
                disabled={Boolean(busy)}
                maxLength={maxLength}
                placeholder={t(managed ? 'manager.chat.input' : 'manager.input')}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    if (!busy && question.trim().length >= minLength) void ask();
                  }
                }}
              />
            </div>
            <Button
              aria-label={t('manager.send')}
              disabled={Boolean(busy) || question.trim().length < minLength}
              htmlType="submit"
              icon={<Icon className={orgStyles.rtlIcon} icon={SendHorizontalIcon} size={16} />}
              loading={busy === 'question'}
              size="large"
              type="primary"
            />
          </Flexbox>
          <p className={orgStyles.hint}>
            {t(managed ? 'manager.chat.readOnly' : 'manager.readOnly')}
          </p>
        </form>
      </Block>

      <Drawer
        height="70%"
        open={historyOpen}
        placement="bottom"
        title={t('manager.history')}
        onClose={() => setHistoryOpen(false)}
      >
        {renderHistory(() => setHistoryOpen(false))}
      </Drawer>
    </div>
  );
};

const ManagerWorkspace = ({
  workspace,
  orgId,
  orgWide = false,
  teamId,
  teams = [],
  unit,
  zone,
}: ManagerProps) => {
  const { t } = useTranslation('orgReporting');
  const range = useReportRange(zone);
  if (!range.valid)
    return (
      <div {...stylex.props(styles.shell)}>
        <Block variant="outlined" {...stylex.props(styles.panel)}>
          <ManagerHeader orgWide={orgWide} range={range} teamId={teamId} teams={teams} />
          <div {...stylex.props(styles.scroller)}>
            <Text role="alert" type="danger">
              {t('date.invalid')}
            </Text>
          </div>
        </Block>
      </div>
    );
  return (
    <ManagerSession
      orgId={orgId}
      orgWide={orgWide}
      range={range}
      teamId={teamId}
      teams={teams}
      unit={unit}
      workspace={workspace}
      key={JSON.stringify({
        orgId,
        teamId,
        managed: workspace.data.aiManagerChatEnabled,
        actor: workspace.data.id,
        generation: workspace.data.generation,
        role: workspace.data.role,
        managedTeams: workspace.data.managedTeamIds,
      })}
    />
  );
};

export const OrgAiManager = (scope: ManagerProps) => {
  const { ready } = useTranslation('orgReporting');
  if (!ready) return <SkeletonBar height={80} width={220} />;
  return <ManagerWorkspace {...scope} />;
};
