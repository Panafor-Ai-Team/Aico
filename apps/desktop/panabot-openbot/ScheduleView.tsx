import { Button, CalendarClock, Input, Plus, Textarea } from '@openbot/ui';
import { RoutineCalendar } from '@openbot/ui/features/conversation/RoutineCalendar';
import { createMemo, createSignal, For, onSettled, Show } from 'solid-js';

import type { PanabotRoutine, PanabotScheduleRule } from '../src/common/panabot/contracts';
import {
  nextExtendedOccurrence,
  routineOccurrence,
} from '../src/main/modules/panabot/repositorySchedule';
import type { WorkspaceClient } from './client';
import type { EmbeddedWorkspace } from './contract';
import { labelsFor } from './labels';
import { agentProfile } from './presentation';
import { sectionTerms } from './sectionLabels';
import { WorkspaceDialog } from './WorkspaceEditors';

interface Editing {
  botId: string;
  routine?: PanabotRoutine;
}

export function ScheduleView(props: {
  client: WorkspaceClient;
  error: () => void;
  openAgent: (id: string) => void;
  state: EmbeddedWorkspace;
}) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = [...new Set([zone, 'UTC', ...Intl.supportedValuesOf('timeZone')])];
  const [now, setNow] = createSignal(new Date());
  onSettled(() => {
    let timer: number;
    const tick = () => {
      const wall = new Date();
      setNow(wall);
      timer = window.setTimeout(tick, 60_000 - (wall.getTime() % 60_000));
    };
    tick();
    return () => window.clearTimeout(timer);
  });
  const bots = () => props.state.snapshot.bots.filter((bot) => !bot.archived);
  const [entry, edit] = createSignal<Editing>();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<
    'invalidZone' | 'noEligible' | 'scheduleFailed' | 'scheduleComputerFailed'
  >();
  let retry: { signature: string; commandId: string } | undefined;
  const common = () => labelsFor(props.state.locale);
  const terms = () => sectionTerms(props.state.locale);
  const make = (id: string) => {
    if (!bots().some((bot) => bot.id === id)) return;
    retry = undefined;
    setError(undefined);
    edit({ botId: id });
  };
  const open = (id: string) => {
    const routine = props.state.snapshot.routines.find((item) => item.id === id);
    if (!routine) return;
    retry = undefined;
    setError(undefined);
    edit({ botId: routine.botId, routine });
  };
  const close = () => {
    if (!busy()) edit(undefined);
  };
  const schedules = () => props.state.snapshot.routines;
  const selectedSchedule = () => schedules().find((routine) => routine.id === entry()?.routine?.id);
  const changeComputerGrant = async (routine: PanabotRoutine) => {
    setBusy(true);
    setError(undefined);
    try {
      await props.client.request({
        enabled: !routine.computerGrant,
        revision: routine.revision,
        routineId: routine.id,
        type: 'setRoutineComputer',
      });
    } catch {
      setError('scheduleComputerFailed');
    } finally {
      setBusy(false);
    }
  };
  const nextRule = createMemo(() =>
    schedules().reduce<PanabotRoutine | undefined>(
      (first, item) => (item.enabled && (!first || item.nextAt < first.nextAt) ? item : first),
      undefined,
    ),
  );
  const timeLabel = (at: number, timezone: string) =>
    new Intl.DateTimeFormat(props.state.locale, {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: timezone,
    }).format(at) +
    ' · ' +
    timezone;
  const routines = () =>
    schedules().map((item) => ({
      agentIds: [item.botId],
      id: item.id,
      name: item.name,
      schedule: { kind: 'daily' as const, time: item.time },
    }));
  // nextAt is the scheduler's committed next occurrence. A paused rule belongs in the rule list.
  const upcoming = () =>
    schedules()
      .filter((item) => item.enabled)
      .map((item) => ({
        id: item.id + '/next',
        routineId: item.id,
        at: new Date(item.nextAt).toISOString(),
        status: 'active' as const,
      }));
  const save = async (form: HTMLFormElement, editor: Editing) => {
    if (busy() || !form.reportValidity()) return;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? '').trim();
    if (!bots().some((bot) => bot.id === value('agent'))) {
      setError('noEligible');
      return;
    }
    const timezone = value('timezone');
    try {
      new Intl.DateTimeFormat('en', { timeZone: timezone });
    } catch {
      setError('invalidZone');
      return;
    }
    const routine = editor.routine;
    const scheduleKind = (value('scheduleKind') || 'daily') as PanabotScheduleRule['kind'];
    let scheduleRule: PanabotScheduleRule | undefined;
    if (scheduleKind === 'weekly') {
      const days = data
        .getAll('daysOfWeek')
        .map((v) => Number(v))
        .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
      if (!days.length) {
        setError('scheduleFailed');
        return;
      }
      scheduleRule = { daysOfWeek: days, kind: 'weekly', time: value('time'), timezone };
    } else if (scheduleKind === 'monthly') {
      const dayOfMonth = Number(value('dayOfMonth'));
      if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) {
        setError('scheduleFailed');
        return;
      }
      scheduleRule = { dayOfMonth, kind: 'monthly', time: value('time'), timezone };
    } else if (scheduleKind === 'interval') {
      const everyMinutes = Number(value('everyMinutes'));
      if (!Number.isInteger(everyMinutes) || everyMinutes < 1 || everyMinutes > 10_080) {
        setError('scheduleFailed');
        return;
      }
      scheduleRule = { everyMinutes, kind: 'interval' };
    } else if (scheduleKind === 'cron') {
      const expression = value('cronExpression');
      if (!expression) {
        setError('scheduleFailed');
        return;
      }
      scheduleRule = { expression, kind: 'cron', timezone };
    }
    const command = {
      ...(routine && { expectedRevision: routine.revision, id: routine.id }),
      botId: value('agent'),
      enabled: data.has('enabled'),
      name: value('name'),
      prompt: value('instructions'),
      ...(scheduleRule && { scheduleRule }),
      time: value('time') || '09:00',
      timezone,
      type: 'saveRoutine' as const,
    };
    if (!command.name || !command.prompt) return;
    const signature = JSON.stringify(command);
    if (retry?.signature !== signature) retry = { signature, commandId: crypto.randomUUID() };
    setBusy(true);
    setError(undefined);
    try {
      await props.client.request({
        type: 'command',
        command: { ...command, commandId: retry.commandId },
      });
      edit(undefined);
      retry = undefined;
    } catch {
      setError('scheduleFailed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="panabot-section panabot-schedule" data-panabot-section="schedule">
      <Show when={nextRule()}>
        {(rule) => (
          <Button
            class="panabot-schedule-next"
            type="button"
            variant="outline"
            onClick={() => open(rule().id)}
          >
            <CalendarClock aria-hidden="true" size={16} />
            <span>{terms().next}</span>
            <strong dir="auto">{rule().name}</strong>
            <time datetime={new Date(rule().nextAt).toISOString()}>
              {timeLabel(rule().nextAt, rule().timezone)}
            </time>
          </Button>
        )}
      </Show>
      <RoutineCalendar
        agents={bots().map(agentProfile)}
        now={now()}
        routines={routines()}
        runs={upcoming()}
        timeZone={zone}
        weekStartsOn={props.state.locale.startsWith('fa') ? 6 : 1}
        onCreateRoutine={make}
        onOpenAgent={props.openAgent}
        onOpenRoutine={open}
      />
      <Show when={!bots().length}>
        <p role="status">{terms().noAgent}</p>
      </Show>
      <Show when={schedules().length}>
        <section class="panabot-routine-list">
          <div class="panabot-routine-heading">
            <h3>{terms().schedules}</h3>
            <Button
              disabled={!bots().length}
              size="sm"
              type="button"
              onClick={() => make(bots()[0]?.id ?? '')}
            >
              <Plus aria-hidden="true" />
              {terms().newSchedule}
            </Button>
          </div>
          <ul>
            <For each={schedules()} keyed={(item) => item.id}>
              {(item) => (
                <li>
                  <Button
                    class="panabot-routine-row"
                    type="button"
                    variant="ghost"
                    onClick={() => open(item().id)}
                  >
                    <span>
                      <strong dir="auto">{item().name}</strong>
                      <small>
                        <bdi>{item().time}</bdi> · <bdi>{item().timezone}</bdi> ·{' '}
                        <bdi>
                          {props.state.snapshot.bots.find((bot) => bot.id === item().botId)?.name}
                        </bdi>
                      </small>
                      <Show when={item().enabled}>
                        <small>
                          {terms().next} ·{' '}
                          <time datetime={new Date(item().nextAt).toISOString()}>
                            {timeLabel(item().nextAt, item().timezone)}
                          </time>
                        </small>
                      </Show>
                    </span>
                    <small>{item().enabled ? terms().active : terms().paused}</small>
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </section>
      </Show>
      <Show keyed when={entry()}>
        {(editor) => {
          const [dailyTime, setDailyTime] = createSignal(editor.routine?.time ?? '09:00');
          const [draftZone, setDraftZone] = createSignal(editor.routine?.timezone ?? zone);
          const [enabled, setEnabled] = createSignal(editor.routine?.enabled ?? false);
          const [scheduleKind, setScheduleKind] = createSignal<PanabotScheduleRule['kind']>(
            editor.routine?.scheduleRule?.kind ?? 'daily',
          );
          const [cronExpr, setCronExpr] = createSignal(
            editor.routine?.scheduleRule?.kind === 'cron'
              ? editor.routine.scheduleRule.expression
              : '0 9 * * 1-5',
          );
          const [intervalMins, setIntervalMins] = createSignal(
            editor.routine?.scheduleRule?.kind === 'interval'
              ? String(editor.routine.scheduleRule.everyMinutes)
              : '60',
          );
          const [monthDay, setMonthDay] = createSignal(
            editor.routine?.scheduleRule?.kind === 'monthly'
              ? String(editor.routine.scheduleRule.dayOfMonth)
              : '1',
          );
          const [weekDays, setWeekDays] = createSignal<number[]>(
            editor.routine?.scheduleRule?.kind === 'weekly'
              ? editor.routine.scheduleRule.daysOfWeek
              : [1, 3, 5],
          );
          const next = createMemo(() => {
            if (!enabled()) return;
            const routine = editor.routine;
            const timezone = draftZone().trim();
            try {
              const kind = scheduleKind();
              if (kind === 'daily') {
                if (
                  routine?.enabled &&
                  !routine.scheduleRule &&
                  timezone === routine.timezone &&
                  dailyTime() === routine.time
                )
                  return routine.nextAt;
                return routineOccurrence(dailyTime(), timezone, now().getTime(), 'next').at;
              }
              if (kind === 'weekly') {
                return nextExtendedOccurrence(
                  { daysOfWeek: weekDays(), kind: 'weekly', time: dailyTime(), timezone },
                  now().getTime(),
                );
              }
              if (kind === 'monthly') {
                return nextExtendedOccurrence(
                  { dayOfMonth: Number(monthDay()), kind: 'monthly', time: dailyTime(), timezone },
                  now().getTime(),
                );
              }
              if (kind === 'interval') {
                return nextExtendedOccurrence(
                  { everyMinutes: Number(intervalMins()), kind: 'interval' },
                  now().getTime(),
                );
              }
              return nextExtendedOccurrence(
                { expression: cronExpr().trim(), kind: 'cron', timezone },
                now().getTime(),
              );
            } catch {
              return undefined;
            }
          });
          return (
            <WorkspaceDialog close={close} title={editor.routine?.name ?? terms().newSchedule}>
              <form
                class="panabot-edit-form panabot-schedule-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void save(event.currentTarget, editor);
                }}
              >
                <label>
                  {terms().scheduleName}
                  <Input
                    required
                    dir="auto"
                    maxlength={180}
                    name="name"
                    value={editor.routine?.name ?? ''}
                  />
                </label>
                <label>
                  {terms().agent}
                  <select required class="ui-select-trigger" name="agent" value={editor.botId}>
                    <Show when={!bots().some((bot) => bot.id === editor.botId)}>
                      <option disabled selected value="">
                        {terms().noEligible}
                      </option>
                    </Show>
                    <For each={bots()}>
                      {(bot) => (
                        <option selected={bot.id === editor.botId} value={bot.id}>
                          {bot.name}
                        </option>
                      )}
                    </For>
                  </select>
                </label>
                <label>
                  {common().instructions}
                  <Textarea
                    required
                    dir="auto"
                    maxlength={32000}
                    name="instructions"
                    rows={3}
                    value={editor.routine?.prompt ?? ''}
                  />
                </label>
                <label>
                  {props.state.locale.startsWith('fa')
                    ? 'نوع تکرار'
                    : props.state.locale.startsWith('fr')
                      ? 'Fréquence'
                      : 'Recurrence'}
                  <select
                    class="ui-select-trigger"
                    name="scheduleKind"
                    value={scheduleKind()}
                    onChange={(e) =>
                      setScheduleKind(e.currentTarget.value as PanabotScheduleRule['kind'])
                    }
                  >
                    <option selected={scheduleKind() === 'daily'} value="daily">
                      {props.state.locale.startsWith('fa') ? 'روزانه' : 'Daily'}
                    </option>
                    <option selected={scheduleKind() === 'weekly'} value="weekly">
                      {props.state.locale.startsWith('fa') ? 'هفتگی' : 'Weekly'}
                    </option>
                    <option selected={scheduleKind() === 'monthly'} value="monthly">
                      {props.state.locale.startsWith('fa') ? 'ماهانه' : 'Monthly'}
                    </option>
                    <option selected={scheduleKind() === 'interval'} value="interval">
                      {props.state.locale.startsWith('fa') ? 'بازه‌ای (دقیقه)' : 'Interval (min)'}
                    </option>
                    <option selected={scheduleKind() === 'cron'} value="cron">
                      Cron
                    </option>
                  </select>
                </label>
                <Show when={scheduleKind() === 'weekly'}>
                  <div class="panabot-studio-row">
                    <For
                      each={[
                        { d: 6, en: 'Sat', fa: 'ش' },
                        { d: 0, en: 'Sun', fa: 'ی' },
                        { d: 1, en: 'Mon', fa: 'د' },
                        { d: 2, en: 'Tue', fa: 'س' },
                        { d: 3, en: 'Wed', fa: 'چ' },
                        { d: 4, en: 'Thu', fa: 'پ' },
                        { d: 5, en: 'Fri', fa: 'ج' },
                      ]}
                    >
                      {(item) => (
                        <label class="panabot-schedule-check">
                          <input
                            checked={weekDays().includes(item.d)}
                            name="daysOfWeek"
                            type="checkbox"
                            value={String(item.d)}
                            onChange={(e) => {
                              const checked = e.currentTarget.checked;
                              setWeekDays((cur) =>
                                checked
                                  ? [...new Set([...cur, item.d])]
                                  : cur.filter((x) => x !== item.d),
                              );
                            }}
                          />
                          {props.state.locale.startsWith('fa') ? item.fa : item.en}
                        </label>
                      )}
                    </For>
                  </div>
                </Show>
                <Show when={scheduleKind() === 'monthly'}>
                  <label>
                    {props.state.locale.startsWith('fa')
                      ? 'روز ماه (۱ تا ۳۱)'
                      : 'Day of month (1-31)'}
                    <Input
                      max={31}
                      min={1}
                      name="dayOfMonth"
                      type="number"
                      value={monthDay()}
                      onValueChange={setMonthDay}
                    />
                  </label>
                </Show>
                <Show when={scheduleKind() === 'interval'}>
                  <label>
                    {props.state.locale.startsWith('fa') ? 'هر چند دقیقه' : 'Every N minutes'}
                    <Input
                      max={10080}
                      min={1}
                      name="everyMinutes"
                      type="number"
                      value={intervalMins()}
                      onValueChange={setIntervalMins}
                    />
                  </label>
                </Show>
                <Show when={scheduleKind() === 'cron'}>
                  <label>
                    Cron (min hr dom mon dow)
                    <Input
                      dir="ltr"
                      name="cronExpression"
                      value={cronExpr()}
                      onValueChange={setCronExpr}
                    />
                  </label>
                </Show>
                <label>
                  {terms().dailyTime}
                  <Input
                    required
                    name="time"
                    type="time"
                    value={dailyTime()}
                    onValueChange={setDailyTime}
                  />
                </label>
                <label>
                  {terms().zone}
                  <Input
                    required
                    dir="ltr"
                    list="panabot-timezones"
                    maxlength={80}
                    name="timezone"
                    value={draftZone()}
                    onValueChange={(value) => {
                      setDraftZone(value);
                      if (error() === 'invalidZone') setError(undefined);
                    }}
                  />
                </label>
                <datalist id="panabot-timezones">
                  <For each={zones}>{(name) => <option value={name} />}</For>
                </datalist>
                <label class="panabot-schedule-check">
                  <input
                    checked={enabled()}
                    name="enabled"
                    type="checkbox"
                    onChange={(event) => setEnabled(event.currentTarget.checked)}
                  />
                  {terms().enabled}
                </label>
                <Show when={next()}>
                  {(at) => (
                    <p class="panabot-schedule-estimate" role="status">
                      <strong>{terms().nextIfSaved}</strong>
                      <time datetime={new Date(at()).toISOString()}>
                        {timeLabel(at(), draftZone().trim())}
                      </time>
                    </p>
                  )}
                </Show>
                <Show
                  when={
                    props.state.computerControlSupported &&
                    selectedSchedule()?.enabled &&
                    selectedSchedule()
                  }
                >
                  {(routine) => (
                    <Button
                      disabled={busy()}
                      type="button"
                      variant="ghost"
                      onClick={() => void changeComputerGrant(routine())}
                    >
                      {routine().computerGrant
                        ? terms().scheduleComputerRevoke
                        : terms().scheduleComputerAllow}
                    </Button>
                  )}
                </Show>
                <Show when={error()}>{(code) => <p role="alert">{terms()[code()]}</p>}</Show>
                <div class="panabot-actions">
                  <Button disabled={busy()} type="button" variant="ghost" onClick={close}>
                    {common().cancel}
                  </Button>
                  <Button disabled={busy() || !bots().length} type="submit">
                    {common().save}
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
