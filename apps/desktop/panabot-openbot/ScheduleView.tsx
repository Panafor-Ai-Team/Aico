import { Button, Input, Textarea } from '@openbot/ui';
import { RoutineCalendar } from '@openbot/ui/features/conversation/RoutineCalendar';
import { createSignal, For, Show } from 'solid-js';

import type { PanabotRoutine } from '../src/common/panabot/contracts';
import type { WorkspaceClient } from './client';
import type { EmbeddedWorkspace } from './contract';
import { labelsFor } from './labels';
import { agentProfile } from './presentation';
import { WorkspaceDialog } from './WorkspaceEditors';

export function ScheduleView(props: {
  client: WorkspaceClient;
  error: () => void;
  openAgent: (id: string) => void;
  state: EmbeddedWorkspace;
}) {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = new Date();
  const bots = () => props.state.snapshot.bots.filter((bot) => !bot.archived);
  const [entry, edit] = createSignal<PanabotRoutine | 'new'>();
  const [busy, setBusy] = createSignal(false);
  const copy = () => labelsFor(props.state.locale);
  const language = () => props.state.locale.split('-')[0];
  const wording = () =>
    language() === 'fa'
      ? { add: 'زمان‌بندی جدید', agent: 'ایجنت', enabled: 'فعال', time: 'زمان روزانه' }
      : language() === 'fr'
        ? {
            add: 'Nouvelle planification',
            agent: 'Agent',
            enabled: 'Activé',
            time: 'Heure quotidienne',
          }
        : { add: 'New schedule', agent: 'Agent', enabled: 'Enabled', time: 'Daily time' };
  const editRoutine = (id: string) =>
    edit(props.state.snapshot.routines.find((routine) => routine.id === id));
  const routines = () =>
    props.state.snapshot.routines.map((routine) => ({
      agentIds: [routine.botId],
      id: routine.id,
      name: routine.name,
      schedule: { kind: 'daily' as const, time: routine.time },
    }));
  const upcoming = () =>
    props.state.snapshot.routines.map((routine) => ({
      at: new Date(routine.nextAt).toISOString(),
      id: routine.id + '/next',
      routineId: routine.id,
      status: routine.enabled ? ('active' as const) : ('paused' as const),
    }));

  return (
    <div class="panabot-schedule">
      <div class="panabot-page-action">
        <Button disabled={!bots().length} variant="ghost" onClick={() => edit('new')}>
          {wording().add}
        </Button>
      </div>
      <RoutineCalendar
        agents={bots().map(agentProfile)}
        hostName={props.state.workspace}
        now={today}
        routines={routines()}
        runs={upcoming()}
        timeZone={timezone}
        onCreateRoutine={() => edit('new')}
        onOpenAgent={props.openAgent}
        onOpenRoutine={editRoutine}
      />
      <Show when={entry()}>
        {(selected) => {
          const existing = () => {
            const current = selected();
            return current === 'new' ? undefined : current;
          };
          return (
            <WorkspaceDialog
              close={() => edit(undefined)}
              title={existing()?.name ?? wording().add}
            >
              <form
                class="panabot-edit-form"
                onSubmit={async (event) => {
                  event.preventDefault();
                  if (busy()) return;
                  const values = new FormData(event.currentTarget);
                  const routine = existing();
                  setBusy(true);
                  try {
                    await props.client.command({
                      ...(routine && { expectedRevision: routine.revision, id: routine.id }),
                      botId: String(values.get('agent') ?? ''),
                      enabled: values.has('enabled'),
                      name: String(values.get('name') ?? '').trim(),
                      prompt: String(values.get('instructions') ?? '').trim(),
                      time: String(values.get('time') ?? ''),
                      timezone: routine?.timezone ?? timezone,
                      type: 'saveRoutine',
                    });
                    edit(undefined);
                  } catch {
                    props.error();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <label>
                  {copy().name}
                  <Input required maxlength={180} name="name" value={existing()?.name ?? ''} />
                </label>
                <label>
                  {wording().agent}
                  <select
                    class="ui-select-trigger"
                    name="agent"
                    value={existing()?.botId ?? bots()[0]?.id}
                  >
                    <For each={bots()}>
                      {(bot) => (
                        <option
                          selected={bot.id === (existing()?.botId ?? bots()[0]?.id)}
                          value={bot.id}
                        >
                          {bot.name}
                        </option>
                      )}
                    </For>
                  </select>
                </label>
                <label>
                  {copy().instructions}
                  <Textarea required name="instructions" value={existing()?.prompt ?? ''} />
                </label>
                <label>
                  {wording().time}
                  <Input required name="time" type="time" value={existing()?.time ?? '09:00'} />
                </label>
                <div>
                  <label>
                    <input checked={existing()?.enabled ?? false} name="enabled" type="checkbox" />{' '}
                    {wording().enabled}
                  </label>
                </div>
                <div class="panabot-actions">
                  <Button type="button" variant="ghost" onClick={() => edit(undefined)}>
                    {copy().cancel}
                  </Button>
                  <Button disabled={busy()} type="submit">
                    {copy().save}
                  </Button>
                </div>
              </form>
            </WorkspaceDialog>
          );
        }}
      </Show>
    </div>
  );
}
