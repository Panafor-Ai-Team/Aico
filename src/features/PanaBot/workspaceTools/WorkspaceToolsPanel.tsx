import { Flexbox, Text } from '@lobehub/ui';
import { Button, Input, Select, TextArea } from '@lobehub/ui/base-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type {
  ContactStage,
  PanabotContact,
  PanabotScope,
  PanabotSnapshot,
  PanabotWorkflow,
} from '../bridge';
import { styles } from '../styles';
import type { SendCommand } from '../useLocalWorkspace';

interface Props {
  scope: PanabotScope;
  send: SendCommand;
  snapshot: PanabotSnapshot;
}
const stages: ContactStage[] = ['lead', 'customer', 'former'];

function Contacts({ contacts, send }: { contacts: PanabotContact[]; send: SendCommand }) {
  const { t } = useTranslation('panabot');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<PanabotContact | 'new'>();
  const filtered = contacts.filter((item) =>
    [item.name, item.company, item.email]
      .join(' ')
      .toLocaleLowerCase()
      .includes(query.toLocaleLowerCase()),
  );
  return (
    <Flexbox gap={10}>
      <h2 className={styles.subtitle}>{t('tools.contacts')}</h2>
      <div className={styles.row}>
        <Input
          aria-label={t('tools.search')}
          placeholder={t('tools.search')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button onClick={() => setEditing('new')}>{t('tools.addContact')}</Button>
      </div>
      {filtered.map((item) => (
        <Button className={styles.bot} key={item.id} onClick={() => setEditing(item)}>
          {item.name} · {t(('tools.' + item.stage) as 'tools.lead')}
        </Button>
      ))}
      {editing && (
        <ContactForm
          close={() => setEditing(undefined)}
          contact={editing === 'new' ? undefined : editing}
          key={editing === 'new' ? 'add' : editing.id}
          send={send}
        />
      )}
    </Flexbox>
  );
}

function ContactForm({
  contact,
  send,
  close,
}: {
  close: () => void;
  contact?: PanabotContact;
  send: SendCommand;
}) {
  const { t } = useTranslation('panabot');
  const [value, set] = useState(
    contact ?? {
      company: '',
      email: '',
      name: '',
      notes: '',
      phone: '',
      stage: 'lead' as ContactStage,
    },
  );
  const [busy, setBusy] = useState(false);
  return (
    <form
      className={styles.panel}
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy || !value.name.trim()) return;
        setBusy(true);
        try {
          const { name, company, email, phone, notes, stage } = value;
          const state = await send({
            company,
            email,
            name,
            notes,
            phone,
            stage,
            type: 'saveContact',
            ...(contact && { expectedRevision: contact.revision, id: contact.id }),
          });
          if (state) close();
        } finally {
          setBusy(false);
        }
      }}
    >
      <Flexbox gap={8}>
        {(['name', 'company', 'email', 'phone'] as const).map((key) => (
          <label className={styles.field} key={key}>
            {t(key === 'name' ? 'name' : (('tools.' + key) as 'tools.company'))}
            <Input
              required={key === 'name'}
              type={key === 'email' ? 'email' : 'text'}
              value={value[key]}
              onChange={(event) => set({ ...value, [key]: event.target.value })}
            />
          </label>
        ))}
        <label className={styles.field}>
          {t('tools.stage')}
          <Select
            value={value.stage}
            options={stages.map((stage) => ({
              label: t(('tools.' + stage) as 'tools.lead'),
              value: stage,
            }))}
            onChange={(stage) => {
              if (stages.includes(stage as ContactStage))
                set({ ...value, stage: stage as ContactStage });
            }}
          />
        </label>
        <label className={styles.field}>
          {t('tools.notes')}
          <TextArea
            value={value.notes}
            onChange={(e) => set({ ...value, notes: e.target.value })}
          />
        </label>
        <div className={styles.row}>
          <Button disabled={busy} htmlType="submit" type="primary">
            {t('save')}
          </Button>
          <Button onClick={close}>{t('cancel')}</Button>
        </div>
      </Flexbox>
    </form>
  );
}

function WorkflowForm({
  definition,
  send,
  snapshot,
  close,
}: { close: () => void; definition?: PanabotWorkflow } & Pick<Props, 'send' | 'snapshot'>) {
  const { t } = useTranslation('panabot');
  const bots = snapshot.bots.filter((bot) => !bot.archived);
  const newStep = () => ({ botId: bots[0]?.id ?? '', instruction: '', key: crypto.randomUUID() });
  const [name, setName] = useState(definition?.name ?? '');
  const [steps, setSteps] = useState(
    () => definition?.steps.map((step) => ({ ...step, key: crypto.randomUUID() })) ?? [newStep()],
  );
  const [busy, setBusy] = useState(false);
  const valid =
    name.trim() && steps.every((s) => s.instruction.trim() && bots.some((b) => b.id === s.botId));
  return (
    <form
      className={styles.panel}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!valid || busy) return;
        setBusy(true);
        try {
          const state = await send({
            name,
            steps: steps.map(({ botId, instruction }) => ({ botId, instruction })),
            type: 'saveWorkflow',
            ...(definition && { id: definition.id, expectedRevision: definition.revision }),
          });
          if (state) close();
        } finally {
          setBusy(false);
        }
      }}
    >
      <Flexbox gap={10}>
        <label className={styles.field}>
          {t('name')}
          <Input required value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {steps.map((step, index) => (
          <fieldset className={styles.panel} key={step.key}>
            <legend>{t('tools.step', { index: index + 1 })}</legend>
            <label className={styles.field}>
              {t('bot.label')}
              <Select
                options={bots.map((bot) => ({ label: bot.name, value: bot.id }))}
                value={step.botId}
                onChange={(botId) =>
                  setSteps(
                    steps.map((s) => (s.key === step.key ? { ...s, botId: String(botId) } : s)),
                  )
                }
              />
            </label>
            <label className={styles.field}>
              {t('tools.instruction')}
              <TextArea
                required
                value={step.instruction}
                onChange={(e) =>
                  setSteps(
                    steps.map((s) =>
                      s.key === step.key ? { ...s, instruction: e.target.value } : s,
                    ),
                  )
                }
              />
            </label>
            <Button
              disabled={steps.length === 1}
              onClick={() => setSteps(steps.filter((s) => s.key !== step.key))}
            >
              {t('tools.removeStep')}
            </Button>
          </fieldset>
        ))}
        <div className={styles.row}>
          <Button disabled={steps.length >= 12} onClick={() => setSteps([...steps, newStep()])}>
            {t('tools.addStep')}
          </Button>
          <Button disabled={!valid || busy} htmlType="submit" type="primary">
            {t('save')}
          </Button>
          <Button onClick={close}>{t('cancel')}</Button>
        </div>
      </Flexbox>
    </form>
  );
}

export function WorkspaceToolsPanel({ snapshot, send }: Props) {
  const { t } = useTranslation('panabot');
  const [edit, setEdit] = useState<PanabotWorkflow | 'new'>();
  const [selectedId, setSelectedId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [contactId, setContact] = useState('');
  const [busy, setBusy] = useState(false);
  const workflow = snapshot.workflows.find((w) => w.id === selectedId) ?? snapshot.workflows[0];
  const recent = snapshot.runs.filter((r) => r.workflow?.id === workflow?.id && r.workflow);
  return (
    <div className={styles.columns}>
      <Contacts contacts={snapshot.contacts} send={send} />
      <Flexbox gap={12}>
        <h2 className={styles.subtitle}>{t('tools.workflows')}</h2>
        <Button
          disabled={!snapshot.bots.some((bot) => !bot.archived)}
          onClick={() => setEdit('new')}
        >
          {t('tools.newWorkflow')}
        </Button>
        {!snapshot.bots.some((bot) => !bot.archived) && (
          <Text type="secondary">{t('tools.needBot')}</Text>
        )}
        {edit ? (
          <WorkflowForm
            close={() => setEdit(undefined)}
            definition={edit === 'new' ? undefined : edit}
            key={edit === 'new' ? 'new' : edit.id}
            send={send}
            snapshot={snapshot}
          />
        ) : (
          workflow && (
            <>
              <label className={styles.field}>
                {t('tools.workflows')}
                <Select
                  options={snapshot.workflows.map((w) => ({ label: w.name, value: w.id }))}
                  value={workflow.id}
                  onChange={(value) => setSelectedId(String(value))}
                />
              </label>
              <ol>
                {workflow.steps.map((step, index) => (
                  <li key={index}>
                    {snapshot.bots.find((b) => b.id === step.botId)?.name} · {step.instruction}
                  </li>
                ))}
              </ol>
              <Button onClick={() => setEdit(workflow)}>{t('edit')}</Button>
              <label className={styles.field}>
                {t('tools.includeContact')}
                <Select
                  value={contactId}
                  options={[
                    { label: t('tools.none'), value: '' },
                    ...snapshot.contacts.map((c) => ({ label: c.name, value: c.id })),
                  ]}
                  onChange={(id) => setContact(String(id ?? ''))}
                />
              </label>
              <label className={styles.field}>
                {t('run.prompt')}
                <TextArea value={prompt} onChange={(e) => setPrompt(e.target.value)} />
              </label>
              <Button
                disabled={!prompt.trim() || busy}
                type="primary"
                onClick={async () => {
                  setBusy(true);
                  try {
                    const state = await send({
                      ...(contactId && { contactId }),
                      expectedRevision: workflow.revision,
                      id: workflow.id,
                      prompt,
                      type: 'startWorkflow',
                    });
                    if (state) setPrompt('');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t('tools.start')}
              </Button>
              {recent.slice(0, 24).map((run) => (
                <div className={styles.panel} key={run.id}>
                  <strong>
                    {t('tools.step', { index: run.workflow!.step })} ·{' '}
                    {t(('status.' + run.status) as 'status.queued')}
                  </strong>
                  {run.result && (
                    <p className={styles.prompt} dir="auto">
                      {run.result}
                    </p>
                  )}
                  {!['succeeded', 'failed', 'cancelled'].includes(run.status) && (
                    <Button onClick={() => void send({ id: run.id, type: 'cancelRun' })}>
                      {t('run.stop')}
                    </Button>
                  )}
                </div>
              ))}
            </>
          )
        )}
      </Flexbox>
    </div>
  );
}
