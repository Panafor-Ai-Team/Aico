import { pickPreferredDefaultOpenRouterModelId } from '@lobechat/business-const';
import { Button, confirmModal, Flexbox, Input, Select, Text, TextArea } from '@lobehub/ui';
import {
  ArchiveIcon,
  BotIcon,
  FileIcon,
  GlobeIcon,
  PaperclipIcon,
  PlusIcon,
  SendIcon,
  XIcon,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  getPanabotBridge,
  type PanabotAttachment,
  type PanabotBot,
  type PanabotRun,
  type PanabotRunStatus,
  type PanabotScope,
  type PanabotSnapshot,
} from './bridge';
import { BotBrowser } from './browser/BrowserPanel';
import { FileLibrary } from './device/FileLibrary';
import Dictation from './Dictation';
import { RunDetails } from './RunDetails';
import { styles } from './styles';
import { ThreadList } from './ThreadList';
import type { PanaBotSession } from './useBotSession';
import { useLiveRun } from './useLiveRun';
import { useLocalSpeech } from './useLocalSpeech';
import type { SendCommand } from './useLocalWorkspace';

interface BotWorkspaceProps {
  attachFile: () => Promise<PanabotAttachment | null | undefined>;
  botSession: PanaBotSession;
  busy: boolean;
  defaultModel: string;
  openArtifact: (id: string) => Promise<void>;
  scope: PanabotScope;
  send: SendCommand;
  snapshot: PanabotSnapshot;
}

interface BotFormProps {
  bot?: PanabotBot;
  busy: boolean;
  defaultModel: string;
  existingBots: PanabotBot[];
  onClose: (id?: string) => void;
  scope: PanabotScope;
  send: SendCommand;
}

function BotForm({ bot, busy, defaultModel, existingBots, onClose, scope, send }: BotFormProps) {
  const { t } = useTranslation('panabot');
  const [name, setName] = useState(bot?.name ?? '');
  const [instructions, setInstructions] = useState(bot?.instructions ?? '');
  const [model, setModel] = useState(bot?.model ?? defaultModel);
  const [catalog, setCatalog] = useState<{ id: string; label: string }[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogFailed, setCatalogFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void getPanabotBridge()
      .models({ scope })
      .then((models) => {
        if (!live) return;
        setCatalog(models);
        setCatalogLoaded(true);
        if (models.length > 0) {
          setModel((current) => {
            if (models.some((item) => item.id === current)) return current;
            return (
              pickPreferredDefaultOpenRouterModelId(models.map((item) => item.id)) ?? models[0]!.id
            );
          });
        }
      })
      .catch(() => {
        if (live) setCatalogFailed(true);
      });
    return () => {
      live = false;
    };
  }, [scope]);

  const options = catalog.map(({ id, label }) => ({ label, value: id }));
  const isModelAvailable = !catalogLoaded || catalog.some((item) => item.id === model);
  const selectValue =
    isModelAvailable && options.some((item) => item.value === model) ? model : undefined;

  return (
    <form
      className={styles.panel}
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy || !name.trim() || !model.trim()) return;
        const next = await send({
          ...(bot && { expectedRevision: bot.revision, id: bot.id }),
          instructions: instructions.trim(),
          model: model.trim(),
          name: name.trim(),
          type: 'saveBot',
        });
        if (next)
          onClose(
            bot?.id ??
              next.bots.find(
                (item) =>
                  item.name === name.trim() &&
                  !existingBots.some((previous) => previous.id === item.id),
              )?.id,
          );
      }}
    >
      <Flexbox gap={12}>
        <h2 className={styles.subtitle}>{t(bot ? 'bot.edit' : 'bot.new')}</h2>
        <label className={styles.field}>
          {t('name')}
          <Input autoFocus required value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className={styles.field}>
          {t('bot.instructions')}
          <TextArea
            rows={3}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </label>
        <label className={styles.field}>
          {t('bot.model')}
          <Select
            options={options}
            value={selectValue}
            onChange={(value) => {
              if (typeof value === 'string') setModel(value);
            }}
          />
          {catalogFailed && (
            <Text role="status" type="secondary">
              {t('bot.modelOffline')}
            </Text>
          )}
        </label>
        <div className={styles.row}>
          <Button
            disabled={busy || !name.trim() || !model.trim() || !isModelAvailable}
            htmlType="submit"
            type="primary"
          >
            {t('save')}
          </Button>
          <Button disabled={busy} onClick={() => onClose()}>
            {t('cancel')}
          </Button>
        </div>
      </Flexbox>
    </form>
  );
}

const stoppable = new Set<PanabotRunStatus>([
  'queued',
  'running',
  'paused',
  'waiting_user',
  'blocked',
  'needs_review',
]);

function BotRuns({
  attachFile,
  bot,
  botSession,
  busy,
  openArtifact,
  scope,
  send,
  snapshot,
  threadId,
}: Omit<BotWorkspaceProps, 'defaultModel'> & { bot: PanabotBot; threadId: string | null }) {
  const { t, i18n } = useTranslation('panabot');
  const draftKey = threadId ?? bot.id;
  const draft = botSession.draft(draftKey);
  const { files, groupId, prompt } = draft;
  const speech = useLocalSpeech(i18n.language);
  const [archive, setArchive] = useState<PanabotRun[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [reading, setReading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const history = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const readOlder = async () => {
    if (reading) return;
    setReading(true);
    try {
      const page = await getPanabotBridge().history({
        before: archive.at(-1)?.id,
        botId: bot.id,
        scope,
        threadId,
      });
      setArchive((earlier) => [...earlier, ...page.runs]);
      setHasMore(page.more);
      setHistoryError(false);
    } catch {
      setHistoryError(true);
    } finally {
      setReading(false);
    }
  };
  const groups = snapshot.groups.filter((g) => g.botIds.includes(bot.id));
  const selectedGroup = groups.find((g) => g.id === groupId);
  const byId = new Map(archive.map((run) => [run.id, run]));
  for (const run of snapshot.runs) {
    if (run.botId === bot.id && (run.threadId ?? null) === threadId) byId.set(run.id, run);
  }
  const runs = [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
  const recent = runs.at(-1);
  const { setTargetRun, targetRun } = botSession;
  const live = useLiveRun(
    scope,
    runs.some(({ status }) => status === 'running' || status === 'queued'),
  );
  useLayoutEffect(() => {
    const list = history.current;
    if (!list) return;
    if (targetRun) {
      const target = document.getElementById('panabot-run-' + targetRun);
      if (target && list.contains(target)) {
        const offset = target.getBoundingClientRect().top - list.getBoundingClientRect().top;
        list.scrollTop += offset;
        followLatest.current = list.scrollHeight - list.scrollTop - list.clientHeight < 32;
      }
      setTargetRun(undefined);
      return;
    }
    if (followLatest.current) list.scrollTop = list.scrollHeight;
  }, [live?.text, recent?.id, recent?.result, recent?.status, setTargetRun, targetRun]);

  return (
    <Flexbox className={styles.conversationPane} gap={12}>
      <h2 className={styles.subtitle}>{t('run.history')}</h2>
      <div
        aria-label={t('run.history')}
        className={styles.historyList}
        ref={history}
        role="region"
        tabIndex={0}
        onScroll={(event) => {
          const list = event.currentTarget;
          followLatest.current = list.scrollHeight - list.scrollTop - list.clientHeight < 32;
        }}
      >
        {snapshot.hasOlderRuns && hasMore && (
          <Button disabled={reading} onClick={() => void readOlder()}>
            {t('history.earlier')}
          </Button>
        )}
        {historyError && (
          <Text role="alert" type="danger">
            {t('error.load')}
          </Text>
        )}
        {runs.length === 0 && <Text type="secondary">{t('run.empty')}</Text>}
        {runs.map((run) => (
          <article className={styles.conversationTurn} id={'panabot-run-' + run.id} key={run.id}>
            <Flexbox gap={8}>
              <div className={styles.row}>
                {run.result && speech.available && (
                  <Button
                    size="small"
                    onClick={() =>
                      speech.active === run.id ? speech.stop() : speech.read(run.id, run.result)
                    }
                  >
                    {t(speech.active === run.id ? 'speech.stop' : 'speech.play')}
                  </Button>
                )}
                <strong>{t(`status.${run.status}`)}</strong>
                <Text type="secondary">
                  {new Date(run.createdAt).toLocaleString(i18n.language)}
                </Text>
                {run.parentId && <Text type="secondary">{t('run.delegated')}</Text>}
              </div>
              <p className={styles.userMessage} dir="auto">
                {run.prompt}
              </p>
              {run.result && (
                <p className={styles.botMessage} dir="auto">
                  {run.result}
                </p>
              )}
              {run.status === 'running' && live?.id === run.id && (
                <p data-panabot-live-response className={styles.botMessage} dir="auto">
                  {live.text}
                </p>
              )}
              <RunDetails busy={busy} run={run} scope={scope} send={send} />
              <div className={styles.row}>
                {snapshot.artifacts
                  .filter((a) => a.runId === run.id)
                  .map((file) => (
                    <Button
                      disabled={busy}
                      icon={FileIcon}
                      key={file.id}
                      onClick={() => void openArtifact(file.id)}
                    >
                      {file.name}
                    </Button>
                  ))}
                {stoppable.has(run.status) && (
                  <Button
                    disabled={busy}
                    size="small"
                    onClick={() => void send({ id: run.id, type: 'cancelRun' })}
                  >
                    {t('run.stop')}
                  </Button>
                )}
                {(!run.parentId ||
                  snapshot.runs.some(
                    (parent) => parent.id === run.parentId && parent.status === 'queued',
                  )) &&
                  (run.status === 'blocked' || run.status === 'paused') && (
                    <Button
                      disabled={busy}
                      size="small"
                      onClick={() => {
                        if (run.status === 'blocked' || run.status === 'paused')
                          void send({ expectedStatus: run.status, id: run.id, type: 'retryRun' });
                      }}
                    >
                      {t('retry')}
                    </Button>
                  )}
                {!run.parentId &&
                  !run.groupId &&
                  !run.workflow &&
                  run.status === 'needs_review' && (
                    <Button
                      disabled={busy}
                      size="small"
                      onClick={() =>
                        confirmModal({
                          cancelText: t('cancel'),
                          content: t('run.reviewDescription'),
                          okText: t('run.freshAttempt'),
                          onOk: async () => {
                            await send({
                              expectedStatus: 'needs_review',
                              id: run.id,
                              type: 'retryRun',
                            });
                          },
                          title: t('run.review'),
                        })
                      }
                    >
                      {t('run.review')}
                    </Button>
                  )}
              </div>
            </Flexbox>
          </article>
        ))}
      </div>
      {!bot.archived && (
        <form
          className={styles.composer}
          onSubmit={async (e) => {
            e.preventDefault();
            if (!prompt.trim() || busy) return;
            const ok = await send({
              attachmentIds: files.map((f) => f.id),
              botId: bot.id,
              groupId: selectedGroup?.id,
              prompt: prompt.trim(),
              ...(threadId && { threadId }),
              type: 'startRun',
            });
            if (ok) {
              botSession.updateDraft(draftKey, (current) => ({
                ...current,
                files: current.files === files ? [] : current.files,
                prompt: current.prompt === prompt ? '' : current.prompt,
              }));
            }
          }}
        >
          <Flexbox gap={8}>
            <label className={styles.field}>
              {t('run.prompt')}
              <TextArea
                required
                maxLength={32000}
                rows={2}
                value={prompt}
                onChange={(e) => {
                  const prompt = e.target.value;
                  botSession.updateDraft(draftKey, (current) => ({ ...current, prompt }));
                }}
              />
            </label>
            {groups.length > 0 && (
              <label className={styles.field}>
                {t('group.label')}
                <Select
                  value={selectedGroup?.id ?? ''}
                  options={[
                    { label: t('run.solo'), value: '' },
                    ...groups.map((g) => ({ label: g.name, value: g.id })),
                  ]}
                  onChange={(value) =>
                    botSession.updateDraft(draftKey, (current) => ({
                      ...current,
                      groupId: String(value ?? ''),
                    }))
                  }
                />
              </label>
            )}
            {files.length > 0 && (
              <div className={styles.row}>
                {files.map((f) => (
                  <Button
                    aria-label={t('file.remove', { name: f.name })}
                    disabled={busy}
                    key={f.id}
                    size="small"
                    onClick={() =>
                      botSession.updateDraft(draftKey, (current) => ({
                        ...current,
                        files: current.files.filter((item) => item.id !== f.id),
                      }))
                    }
                  >
                    {f.name} ×
                  </Button>
                ))}
              </div>
            )}
            <div className={styles.row}>
              <Button
                disabled={busy || !prompt.trim()}
                htmlType="submit"
                icon={SendIcon}
                type="primary"
              >
                {t('run.start')}
              </Button>
              <Dictation
                disabled={busy}
                locale={i18n.language}
                scope={scope}
                onText={(text) =>
                  botSession.updateDraft(draftKey, (current) => ({
                    ...current,
                    prompt: [current.prompt, text].filter(Boolean).join(' ').slice(0, 32000),
                  }))
                }
              />
              <Button
                disabled={busy || files.length >= 8}
                icon={PaperclipIcon}
                onClick={async () => {
                  const added = await attachFile();
                  if (added)
                    botSession.updateDraft(draftKey, (current) =>
                      current.files.length < 8 && !current.files.some((f) => f.id === added.id)
                        ? { ...current, files: [...current.files, added] }
                        : current,
                    );
                }}
              >
                {t('file.attach')}
              </Button>
            </div>
          </Flexbox>
        </form>
      )}
    </Flexbox>
  );
}

export default function BotWorkspace(props: BotWorkspaceProps) {
  const { botSession, busy, defaultModel, send, snapshot } = props;
  const { t } = useTranslation('panabot');
  const { archived, selectedId, setArchived, setSelectedId } = botSession;
  const [editor, setEditor] = useState<PanabotBot | 'new'>();
  const [inspector, setInspector] = useState<'browser' | 'files'>();
  const bots = snapshot.bots.filter((b) => b.archived === archived);
  const selected = bots.find((b) => b.id === selectedId) ?? bots[0];
  const threads = selected ? snapshot.threads.filter((thread) => thread.botId === selected.id) : [];
  const thread = selected
    ? threads.find((item) => item.id === botSession.threadFor(selected.id))
    : undefined;
  const addDraftAttachment = (file: PanabotAttachment) => {
    if (!selected) return;
    const key = thread?.id ?? selected.id;
    botSession.updateDraft(key, (current) =>
      current.files.length < 8 && !current.files.some(({ id }) => id === file.id)
        ? { ...current, files: [...current.files, file] }
        : current,
    );
  };

  return (
    <div className={styles.columns}>
      <aside aria-label={t('tabs.bots')} className={styles.botRail}>
        <Flexbox gap={8}>
          <Button disabled={busy} icon={PlusIcon} onClick={() => setEditor('new')}>
            {t('bot.new')}
          </Button>
          {bots.map((bot) => (
            <Button
              aria-pressed={bot.id === selected?.id}
              className={styles.bot}
              icon={BotIcon}
              key={bot.id}
              type={bot.id === selected?.id ? 'fill' : 'text'}
              onClick={() => {
                setSelectedId(bot.id);
                setEditor(undefined);
              }}
            >
              {bot.name}
            </Button>
          ))}
          <Button
            aria-pressed={archived}
            icon={ArchiveIcon}
            size="small"
            type="text"
            onClick={() => {
              setArchived(!archived);
              setEditor(undefined);
            }}
          >
            {t(archived ? 'bot.showActive' : 'bot.showArchived')}
          </Button>
          {selected && (
            <ThreadList
              activeId={thread?.id ?? null}
              bot={selected}
              busy={busy}
              key={selected.id}
              select={(id) => botSession.selectThread(selected.id, id)}
              send={send}
              threads={threads}
            />
          )}
        </Flexbox>
      </aside>
      {editor ? (
        <BotForm
          bot={editor === 'new' ? undefined : editor}
          busy={busy}
          defaultModel={defaultModel}
          existingBots={snapshot.bots}
          key={editor === 'new' ? 'new' : editor.id}
          scope={props.scope}
          send={send}
          onClose={(id) => {
            setEditor(undefined);
            if (id) {
              setArchived(false);
              setSelectedId(id);
            }
          }}
        />
      ) : selected ? (
        <Flexbox className={styles.conversation} gap={16}>
          <header className={styles.conversationHeader}>
            <div className={styles.row}>
              <h2 className={styles.subtitle}>{selected.name}</h2>
              {thread && <Text type="secondary">{thread.name}</Text>}
              <Button
                aria-pressed={inspector === 'files'}
                icon={PaperclipIcon}
                size="small"
                type="text"
                onClick={() => setInspector(inspector === 'files' ? undefined : 'files')}
              >
                {t('library.title')}
              </Button>
              {!archived && (
                <Button
                  aria-pressed={inspector === 'browser'}
                  icon={GlobeIcon}
                  size="small"
                  type="text"
                  onClick={() => setInspector(inspector === 'browser' ? undefined : 'browser')}
                >
                  {t('browser.title')}
                </Button>
              )}
              {!archived && (
                <Button
                  disabled={busy}
                  size="small"
                  type="text"
                  onClick={() => setEditor(selected)}
                >
                  {t('edit')}
                </Button>
              )}
              <Button
                disabled={busy}
                size="small"
                type="text"
                onClick={() =>
                  void send({
                    archived: !selected.archived,
                    expectedRevision: selected.revision,
                    id: selected.id,
                    type: 'archiveBot',
                  })
                }
              >
                {t(archived ? 'bot.restore' : 'bot.archive')}
              </Button>
            </div>
          </header>
          <div className={inspector ? styles.inspectorColumns : undefined}>
            <BotRuns
              {...props}
              bot={selected}
              key={thread?.id ?? selected.id}
              threadId={thread?.id ?? null}
            />
            {inspector && (
              <aside
                aria-label={t(inspector === 'files' ? 'library.title' : 'browser.title')}
                className={styles.inspector}
              >
                <Flexbox gap={12}>
                  <header className={styles.inspectorHeader}>
                    <h3 className={styles.subtitle}>
                      {t(inspector === 'files' ? 'library.title' : 'browser.title')}
                    </h3>
                    <Button
                      aria-label={t('library.close')}
                      icon={XIcon}
                      size="small"
                      type="text"
                      onClick={() => setInspector(undefined)}
                    />
                  </header>
                  {inspector === 'files' && (
                    <FileLibrary
                      attachFile={props.attachFile}
                      openArtifact={props.openArtifact}
                      scope={props.scope}
                      snapshot={snapshot}
                      onAttach={archived ? undefined : addDraftAttachment}
                    />
                  )}
                  {inspector === 'browser' && !archived && (
                    <BotBrowser
                      botId={selected.id}
                      busy={busy}
                      key={selected.id}
                      scope={props.scope}
                      send={send}
                      onAttach={addDraftAttachment}
                    />
                  )}
                </Flexbox>
              </aside>
            )}
          </div>
        </Flexbox>
      ) : (
        <Text type="secondary">{t(archived ? 'bot.noArchived' : 'bot.empty')}</Text>
      )}
    </div>
  );
}
