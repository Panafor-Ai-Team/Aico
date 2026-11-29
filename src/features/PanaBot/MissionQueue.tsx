import { Flexbox, Text } from '@lobehub/ui';
import { Button } from '@lobehub/ui/base-ui';
import { useTranslation } from 'react-i18next';

import type { PanabotRun, PanabotRunStatus, PanabotSnapshot } from './bridge';
import { styles } from './styles';

const states: Record<PanabotRunStatus, 'active' | 'attention' | 'finished'> = {
  blocked: 'attention',
  cancelled: 'finished',
  failed: 'finished',
  needs_review: 'attention',
  paused: 'attention',
  queued: 'active',
  running: 'active',
  succeeded: 'finished',
  waiting_user: 'attention',
};

export function MissionQueue({
  open,
  snapshot,
}: {
  open: (run: PanabotRun) => void;
  snapshot: PanabotSnapshot;
}) {
  const { t } = useTranslation('panabot');
  const runs = snapshot.runs.filter((run) => !run.parentId);
  const bots = new Map(snapshot.bots.map((bot) => [bot.id, bot.name]));
  return (
    <Flexbox gap={16}>
      <h2 className={styles.subtitle}>{t('tabs.tasks')}</h2>
      {(['attention', 'active', 'finished'] as const).map((state) => {
        const missions = runs.filter((run) => states[run.status] === state);
        return (
          <section aria-label={t(`queue.${state}`)} className={styles.panel} key={state}>
            <Flexbox gap={6}>
              <h3 className={styles.subtitle}>{t(`queue.${state}`)}</h3>
              {missions.length === 0 && <Text type="secondary">{t('queue.empty')}</Text>}
              {missions.map((mission) => (
                <div className={styles.queueRow} key={mission.id}>
                  <Button className={styles.bot} type="text" onClick={() => open(mission)}>
                    {mission.prompt.split('\n')[0].slice(0, 120)}
                  </Button>
                  <Text fontSize={12} type="secondary">
                    {bots.get(mission.botId)}
                  </Text>
                  <Text fontSize={12} type={state === 'attention' ? 'warning' : 'secondary'}>
                    {t(
                      mission.reason === 'PANABOT_WORKFLOW_CONDITION'
                        ? 'tools.skipped'
                        : `status.${mission.status}`,
                    )}
                  </Text>
                </div>
              ))}
            </Flexbox>
          </section>
        );
      })}
    </Flexbox>
  );
}
