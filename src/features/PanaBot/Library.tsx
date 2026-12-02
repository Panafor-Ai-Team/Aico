import { Flexbox, Text } from '@lobehub/ui';
import { Button, Checkbox, Input, Select, TextArea } from '@lobehub/ui/base-ui';
import { PlusIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ensureElectronIpc } from '@/utils/electron/ipc';

import type {
  PanabotGroup,
  PanabotRoutine,
  PanabotScope,
  PanabotSkill,
  PanabotSnapshot,
} from './bridge';
import { styles } from './styles';
import type { SendCommand } from './useLocalWorkspace';

export type LibraryKind = 'groups' | 'routines' | 'skills';
type Entry = PanabotGroup | PanabotRoutine | PanabotSkill;
interface LibraryProps {
  busy: boolean;
  kind: LibraryKind;
  scope: PanabotScope;
  send: SendCommand;
  snapshot: PanabotSnapshot;
}

export function validTimezone(value: string): boolean {
  if (!value.trim()) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value.trim() });
    return true;
  } catch {
    return false;
  }
}

function LibraryEditor({
  busy,
  entry,
  kind,
  onClose,
  scope,
  send,
  snapshot,
}: LibraryProps & { entry?: Entry; onClose: () => void }) {
  const { t } = useTranslation('panabot');
  const activeBots = snapshot.bots.filter((bot) => !bot.archived);
  const routine = entry && 'time' in entry ? entry : undefined;
  const [name, setName] = useState(entry?.name ?? '');
  const [botIds, setBotIds] = useState(entry && 'botIds' in entry ? entry.botIds : []);
  const [botId, setBotId] = useState(routine?.botId ?? activeBots[0]?.id ?? '');
  const [content, setContent] = useState(
    entry && 'content' in entry ? entry.content : (routine?.prompt ?? ''),
  );
  const [enabled, setEnabled] = useState(routine?.enabled ?? false);
  const [time, setTime] = useState(routine?.time ?? '09:00');
  const [timezone, setTimezone] = useState(
    routine?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const [picking, setPicking] = useState(false);
  const [importError, setImportError] = useState(false);
  const [imported, setImported] = useState(false);
  const pickerActive = useRef(false);
  const importSkill = async () => {
    if (busy || pickerActive.current) return;
    setPicking(true);
    pickerActive.current = true;
    setImportError(false);
    try {
      const draft = await ensureElectronIpc().panabotIntegrations.importSkillMarkdown({ scope });
      if (draft) {
        setName(draft.name);
        setContent(draft.content);
        setImported(true);
      }
    } catch {
      setImportError(true);
    } finally {
      pickerActive.current = false;
      setPicking(false);
    }
  };
  const selectedIds = botIds.filter((id) => activeBots.some((b) => b.id === id));
  const valid =
    name.trim() &&
    (kind === 'groups' ? selectedIds.length > 0 : Boolean(content.trim())) &&
    (kind !== 'routines' ||
      (activeBots.some((b) => b.id === botId) && time && validTimezone(timezone)));

  const save = async () => {
    if (!valid || busy || pickerActive.current) return;
    const common = {
      ...(entry && { expectedRevision: entry.revision, id: entry.id }),
      name: name.trim(),
    };
    const result =
      kind === 'groups'
        ? await send({ ...common, botIds: selectedIds, type: 'saveGroup' })
        : kind === 'skills'
          ? await send({
              ...common,
              botIds: selectedIds,
              content: content.trim(),
              type: 'saveSkill',
            })
          : await send({
              ...common,
              botId,
              enabled,
              prompt: content.trim(),
              time,
              timezone: timezone.trim(),
              type: 'saveRoutine',
            });
    if (result) onClose();
  };

  return (
    <form
      className={styles.panel}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Flexbox gap={12}>
        {kind === 'skills' && (
          <>
            <Button disabled={busy || picking} htmlType="button" onClick={() => void importSkill()}>
              {t('integrations.importSkill')}
            </Button>
            {importError && (
              <Text role="alert" type="danger">
                {t('integrations.skillError')}
              </Text>
            )}
            {imported && <Text role="status">{t('integrations.skillPreview')}</Text>}
          </>
        )}
        <label className={styles.field}>
          {t('name')}
          <Input
            autoFocus
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {kind !== 'groups' && (
          <label className={styles.field}>
            {t(kind === 'skills' ? 'skill.content' : 'run.prompt')}
            <TextArea
              required
              rows={4}
              value={content}
              onChange={(event) => setContent(event.target.value)}
            />
          </label>
        )}
        {kind === 'routines' ? (
          <>
            <label className={styles.field}>
              {t('bot.label')}
              <Select
                options={activeBots.map((b) => ({ label: b.name, value: b.id }))}
                value={botId}
                onChange={(value) => setBotId(String(value ?? ''))}
              />
            </label>
            <div className={styles.row}>
              <label className={styles.field}>
                {t('routine.time')}
                <Input
                  required
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                />
              </label>
              <label className={styles.field}>
                {t('routine.timezone')}
                <Input
                  required
                  aria-invalid={!validTimezone(timezone)}
                  dir="ltr"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                />
              </label>
            </div>
            <Checkbox checked={enabled} onChange={setEnabled}>
              {t('routine.enabled')}
            </Checkbox>
            <Text type="secondary">{t('routine.local')}</Text>
          </>
        ) : (
          <fieldset className={styles.panel}>
            <legend>{t('members')}</legend>
            <Flexbox gap={8}>
              {activeBots.length === 0 && <Text type="secondary">{t('bot.empty')}</Text>}
              {activeBots.map((bot) => (
                <Checkbox
                  checked={selectedIds.includes(bot.id)}
                  key={bot.id}
                  onChange={(checked) => {
                    setBotIds((ids) =>
                      checked ? [...ids, bot.id] : ids.filter((id) => id !== bot.id),
                    );
                  }}
                >
                  {bot.name}
                </Checkbox>
              ))}
            </Flexbox>
          </fieldset>
        )}
        <div className={styles.row}>
          <Button disabled={busy || picking || !valid} htmlType="submit" type="primary">
            {t('save')}
          </Button>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
        </div>
      </Flexbox>
    </form>
  );
}

export default function Library(props: LibraryProps) {
  const { busy, kind, snapshot } = props;
  const { t, i18n } = useTranslation('panabot');
  const [editor, setEditor] = useState<Entry | 'new'>();
  const items = snapshot[kind];
  const hasBot = snapshot.bots.some((b) => !b.archived);

  return (
    <Flexbox gap={12}>
      <div className={styles.row}>
        <h2 className={styles.subtitle}>{t(`tabs.${kind}`)}</h2>
        <Button
          disabled={busy || (!hasBot && kind !== 'skills')}
          icon={PlusIcon}
          size="small"
          onClick={() => setEditor('new')}
        >
          {t(`new.${kind}`)}
        </Button>
      </div>
      {editor && (
        <LibraryEditor
          {...props}
          entry={editor === 'new' ? undefined : editor}
          key={editor === 'new' ? 'new' : editor.id}
          onClose={() => setEditor(undefined)}
        />
      )}
      {items.length === 0 && !editor && (
        <Text type="secondary">
          {t(hasBot || kind === 'skills' ? `empty.${kind}` : 'bot.empty')}
        </Text>
      )}
      {items.map((item: Entry) => (
        <article className={styles.section} key={item.id}>
          <Flexbox gap={4}>
            <div className={styles.row}>
              <strong>{item.name}</strong>
              <Button
                aria-label={t('editNamed', { name: item.name })}
                disabled={busy}
                size="small"
                type="text"
                onClick={() => setEditor(item)}
              >
                {t('edit')}
              </Button>
            </div>
            {'botIds' in item && (
              <details>
                <summary>{t('group.membersCount', { count: item.botIds.length })}</summary>
                <Text type="secondary">
                  {snapshot.bots
                    .filter((b) => item.botIds.includes(b.id))
                    .map((b) => b.name)
                    .join(' · ')}
                </Text>
              </details>
            )}
            {'content' in item && (
              <details>
                <summary className={styles.skillPreview}>
                  {item.content.trim().split('\n', 1)[0] || t('skill.content')}
                </summary>
                <p className={styles.prompt} dir="auto">
                  {item.content}
                </p>
              </details>
            )}
            {'time' in item && (
              <>
                <Text type="secondary">
                  {item.time} · {item.timezone} ·{' '}
                  {t(item.enabled ? 'routine.active' : 'routine.inactive')}
                </Text>
                {item.enabled && (
                  <Text type="secondary">
                    {t('routine.next', {
                      date: new Date(item.nextAt).toLocaleString(i18n.language, {
                        timeZone: item.timezone,
                      }),
                    })}
                  </Text>
                )}
              </>
            )}
          </Flexbox>
        </article>
      ))}
    </Flexbox>
  );
}
