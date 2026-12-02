import { Flexbox, Text } from '@lobehub/ui';
import { Button, Input } from '@lobehub/ui/base-ui';
import { MessageSquareIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { PanabotBot, PanabotThread } from './bridge';
import { styles } from './styles';
import type { SendCommand } from './useLocalWorkspace';

interface Props {
  activeId: string | null;
  bot: PanabotBot;
  busy: boolean;
  select: (id: string | null) => void;
  send: SendCommand;
  threads: PanabotThread[];
}

export function ThreadList({ activeId, bot, busy, select, send, threads }: Props) {
  const { t } = useTranslation('panabot');
  const [name, setName] = useState<string>();
  return (
    <nav aria-label={t('conversation.title')} className={styles.threadList}>
      <Flexbox gap={4}>
        <Text fontSize={12} type="secondary">
          {t('conversation.title')}
        </Text>
        {!bot.archived && (
          <Button
            disabled={busy}
            icon={PlusIcon}
            size="small"
            type="text"
            onClick={() => setName('')}
          >
            {t('conversation.new')}
          </Button>
        )}
        {name !== undefined && (
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (busy || !name.trim()) return;
              const next = await send({ botId: bot.id, name: name.trim(), type: 'saveThread' });
              const thread = next?.threads.find(
                (item) => item.botId === bot.id && !threads.some(({ id }) => id === item.id),
              );
              if (thread) {
                select(thread.id);
                setName(undefined);
              }
            }}
          >
            <Flexbox gap={6}>
              <label className={styles.field}>
                {t('conversation.name')}
                <Input
                  autoFocus
                  required
                  maxLength={180}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <div className={styles.row}>
                <Button
                  disabled={busy || !name.trim()}
                  htmlType="submit"
                  size="small"
                  type="primary"
                >
                  {t('conversation.create')}
                </Button>
                <Button size="small" onClick={() => setName(undefined)}>
                  {t('cancel')}
                </Button>
              </div>
            </Flexbox>
          </form>
        )}
        {[...threads].reverse().map((thread) => (
          <Button
            aria-pressed={activeId === thread.id}
            className={styles.bot}
            icon={MessageSquareIcon}
            key={thread.id}
            size="small"
            type={activeId === thread.id ? 'fill' : 'text'}
            onClick={() => select(thread.id)}
          >
            {thread.name}
          </Button>
        ))}
        <Button
          aria-pressed={activeId === null}
          className={styles.bot}
          icon={MessageSquareIcon}
          size="small"
          type={activeId === null ? 'fill' : 'text'}
          onClick={() => select(null)}
        >
          {t('conversation.missions')}
        </Button>
      </Flexbox>
    </nav>
  );
}
