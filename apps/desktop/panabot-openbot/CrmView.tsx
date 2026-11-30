import {
  Button,
  CircleDot,
  FileText,
  Hash,
  IconButton,
  Input,
  Mail,
  Plus,
  Store,
  Textarea,
  UsersRound,
  X,
} from '@openbot/ui';
import { FileSearch } from '@openbot/ui/features/files/FileList';
import { PageHeader } from '@openbot/ui/features/window/PageHeader';
import { useText } from '@openbot/ui/text';
import { createMemo, createSignal, createStore, For, Show } from 'solid-js';

import type { SheetState } from '../packages/ui/src/features/crm/crm-model';
// The pinned package exports its full CRM. The contacts table and its controls are source-level exports.
import { Empty, Logo } from '../packages/ui/src/features/crm/CrmParts';
import {
  ColumnsMenu,
  filterRows,
  moveColumn,
  orderColumns,
  placeColumn,
  Sheet,
  type SheetColumn,
  sortRows,
  visibleColumns,
} from '../packages/ui/src/features/crm/CrmSheet';
import type { ContactStage, PanabotContact } from '../src/common/panabot/contracts';
import type { EmbeddedWorkspace, WorkspaceAction } from './contract';
import { closeSectionOnEscape, createSectionFocus, SectionBack } from './SectionDetail';
import { sectionTerms } from './sectionLabels';

interface Props {
  request: (action: WorkspaceAction) => Promise<unknown>;
  state: EmbeddedWorkspace;
}
const stageKeys = {
  lead: 'crm.status.lead',
  customer: 'crm.status.customer',
  former: 'crm.status.former',
} as const;
const stages: ContactStage[] = ['lead', 'customer', 'former'];
const emptyContact: Omit<PanabotContact, 'id' | 'revision'> = {
  name: '',
  company: '',
  email: '',
  notes: '',
  phone: '',
  stage: 'lead',
};
const extra = {
  en: { company: 'Company', contacts: 'Contacts', newContact: 'New contact' },
  fa: { company: 'شرکت', contacts: 'مخاطبان', newContact: 'مخاطب جدید' },
  fr: { company: 'Entreprise', contacts: 'Contacts', newContact: 'Nouveau contact' },
};
const sheetDefaults = (): SheetState => ({
  sort: null,
  order: [],
  hidden: [],
  widths: {},
  find: {},
  range: {},
});
type Editing = { initial: typeof emptyContact; id?: string; revision?: number };

export function CrmView(props: Props) {
  const { t } = useText();
  const focus = createSectionFocus();
  const terms = () => sectionTerms(props.state.locale);
  const local = () =>
    props.state.locale.startsWith('fa')
      ? extra.fa
      : props.state.locale.startsWith('fr')
        ? extra.fr
        : extra.en;
  const [query, setQuery] = createSignal('');
  const [layout, setLayout] = createStore<SheetState>(sheetDefaults());
  const [editing, setEditing] = createSignal<Editing | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  let dispatched: { signature: string; commandId: string } | undefined;
  const open = (contact?: PanabotContact) => {
    if (busy()) return;
    focus.capture(() =>
      focus.find(
        contact
          ? '[data-row="' + CSS.escape(contact.id) + '"] .crm-customer-name'
          : '[data-contact-new]',
      ),
    );
    setError(null);
    dispatched = undefined;
    setEditing(
      contact
        ? { initial: { ...contact }, id: contact.id, revision: contact.revision }
        : { initial: { ...emptyContact } },
    );
    focus.detail();
  };
  const close = () => {
    if (!busy()) {
      setEditing(null);
      setError(null);
      focus.restore();
    }
  };
  const records = () => props.state.snapshot.contacts;
  const openId = (id: string) => {
    const contact = records().find((row) => row.id === id);
    if (contact) open(contact);
  };
  const columns = createMemo(() => {
    const definitions = [
      { id: 'name', label: t('crm.field.name'), icon: UsersRound, width: 215 },
      { id: 'company', label: local().company, icon: Store, width: 190 },
      { id: 'email', label: t('crm.field.contactEmail'), icon: Mail, width: 210 },
      { id: 'phone', label: t('crm.field.phone'), icon: Hash, width: 155 },
      { id: 'stage', label: t('crm.field.status'), icon: CircleDot, width: 125 },
      { id: 'notes', label: t('crm.field.notes'), icon: FileText, width: 260 },
    ] as const;
    return definitions.map((definition): SheetColumn<PanabotContact> => {
      const read = (contact: PanabotContact) =>
        definition.id === 'stage' ? t(stageKeys[contact.stage]) : contact[definition.id];
      return {
        ...definition,
        filter: 'text',
        sort: { kind: 'text', value: read },
        text: read,
        cell: (row) =>
          definition.id === 'name' ? (
            <Button
              class="crm-customer-name"
              disabled={busy()}
              type="button"
              variant="ghost"
              onClick={() => open(row)}
            >
              <Logo name={row.name} />
              {row.name}
            </Button>
          ) : (
            read(row)
          ),
      };
    });
  });
  const ordered = createMemo(() => orderColumns(columns(), layout.order));
  const shown = createMemo(() => visibleColumns(ordered(), layout.hidden));
  const ids = (list: readonly SheetColumn<PanabotContact>[]) => list.map((column) => column.id);
  const visibleRows = createMemo(() => {
    const needle = query().trim().toLocaleLowerCase();
    const matches = needle
      ? records().filter((record) =>
          columns().some((col) => col.text(record).toLocaleLowerCase().includes(needle)),
        )
      : records();
    return sortRows(filterRows(matches, shown(), layout.find, layout.range), shown(), layout.sort);
  });

  const save = async (form: HTMLFormElement, original: Editing) => {
    if (busy() || !form.reportValidity()) return;
    const data = new FormData(form);
    const field = (name: string) => String(data.get(name) ?? '').trim();
    const stage = field('stage') as ContactStage;
    if (!stages.includes(stage) || !field('name')) return;
    const values = {
      name: field('name'),
      company: field('company'),
      email: field('email'),
      phone: field('phone'),
      notes: field('notes'),
      stage,
    };
    const signature = JSON.stringify([original.id, original.revision, values]);
    if (!dispatched || dispatched.signature !== signature)
      dispatched = { commandId: crypto.randomUUID(), signature };
    setBusy(true);
    setError(null);
    try {
      await props.request({
        type: 'command',
        command: {
          ...values,
          ...(original.id && { id: original.id, expectedRevision: original.revision }),
          commandId: dispatched.commandId,
          type: 'saveContact',
        },
      });
      setEditing(null);
      dispatched = undefined;
      focus.restore();
    } catch (cause) {
      setError(
        t(
          cause instanceof Error && cause.message.includes('REVISION')
            ? 'crm.page.conflict'
            : 'crm.page.failed',
        ),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      aria-label={t('crm.page.title')}
      class="panabot-section crm-page"
      data-detail={editing() ? '' : undefined}
      data-panabot-section="contacts"
      ref={focus.ref}
      onKeyDown={(event) => {
        if (editing()) closeSectionOnEscape(event, close);
      }}
    >
      <Show when={editing()}>
        <SectionBack close={close} disabled={busy()} label={terms().backContacts} />
      </Show>
      <PageHeader title={t('crm.page.title')}>
        <Button
          data-contact-new=""
          disabled={busy()}
          size="sm"
          type="button"
          onClick={() => open()}
        >
          <Plus aria-hidden="true" />
          {local().newContact}
        </Button>
      </PageHeader>
      <div class="crm-top">
        <div class="crm-top-tools">
          <FileSearch
            class="crm-search"
            label={t('crm.search')}
            value={query()}
            onChange={setQuery}
          />
          <ColumnsMenu
            columns={ordered()}
            hidden={layout.hidden}
            moved={Boolean(layout.order.length || Object.keys(layout.widths).length)}
            onChange={(hidden) =>
              setLayout((d) => {
                d.hidden = hidden;
              })
            }
            onReset={() =>
              setLayout((d) => {
                d.order = [];
                d.widths = {};
                d.hidden = [];
              })
            }
          />
        </div>
      </div>
      <div class="crm-body">
        <div class="crm-customers">
          <Sheet
            columns={shown()}
            current={(row) => row.id === editing()?.id}
            find={layout.find}
            isPrivate={() => false}
            label={local().contacts}
            range={layout.range}
            rowId={(row) => row.id}
            rows={visibleRows()}
            sort={layout.sort}
            widths={layout.widths}
            empty={
              <Empty title={t(records().length ? 'crm.customers.noMatch' : 'crm.customers.none')} />
            }
            onOpen={openId}
            onPrivate={() => undefined}
            onClearFilters={() =>
              setLayout((d) => {
                d.find = {};
                d.range = {};
              })
            }
            onFind={(id, value) =>
              setLayout((d) => {
                if (value) d.find[id] = value;
                else delete d.find[id];
              })
            }
            onHide={(id) =>
              setLayout((d) => {
                if (!d.hidden.includes(id)) d.hidden.push(id);
              })
            }
            onMove={(id, step) =>
              setLayout((d) => {
                d.order = moveColumn(ids(ordered()), ids(shown()), id, step);
              })
            }
            onPlace={(id, target, after) =>
              setLayout((d) => {
                d.order = placeColumn(ids(ordered()), id, target, after);
              })
            }
            onRange={(id, value) =>
              setLayout((d) => {
                if (value) d.range[id] = value;
                else delete d.range[id];
              })
            }
            onSort={(sort) =>
              setLayout((d) => {
                d.sort = sort;
              })
            }
            onWidth={(id, width) =>
              setLayout((d) => {
                if (width === null) delete d.widths[id];
                else d.widths[id] = width;
              })
            }
          />
        </div>
        <div
          class="crm-drawer"
          data-open={editing() ? '' : undefined}
          inert={editing() ? undefined : true}
        >
          <Show keyed when={editing()}>
            {(editor) => (
              <aside
                aria-label={editor.id ? editor.initial.name : local().newContact}
                class="crm-side crm-customer"
              >
                <header class="crm-side-head">
                  <h2>{editor.id ? editor.initial.name : local().newContact}</h2>
                  <IconButton
                    data-detail-focus=""
                    disabled={busy()}
                    label={t('common.close')}
                    variant="ghost"
                    onClick={close}
                  >
                    <X aria-hidden="true" />
                  </IconButton>
                </header>
                <form
                  class="crm-side-body panabot-edit-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save(event.currentTarget, editor);
                  }}
                >
                  <label>
                    {t('crm.field.name')}
                    <Input
                      required
                      dir="auto"
                      maxlength={180}
                      name="name"
                      value={editor.initial.name}
                    />
                  </label>
                  <label>
                    {local().company}
                    <Input
                      dir="auto"
                      maxlength={250}
                      name="company"
                      value={editor.initial.company}
                    />
                  </label>
                  <label>
                    {t('crm.field.contactEmail')}
                    <Input
                      dir="ltr"
                      maxlength={254}
                      name="email"
                      type="email"
                      value={editor.initial.email}
                    />
                  </label>
                  <label>
                    {t('crm.field.phone')}
                    <Input
                      dir="ltr"
                      maxlength={64}
                      name="phone"
                      type="tel"
                      value={editor.initial.phone}
                    />
                  </label>
                  <label>
                    {t('crm.field.status')}
                    <select class="ui-select-trigger" name="stage" value={editor.initial.stage}>
                      <For each={stages}>
                        {(stage) => (
                          <option selected={stage === editor.initial.stage} value={stage}>
                            {t(stageKeys[stage])}
                          </option>
                        )}
                      </For>
                    </select>
                  </label>
                  <label>
                    {t('crm.field.notes')}
                    <Textarea
                      dir="auto"
                      maxlength={16_000}
                      name="notes"
                      rows={4}
                      value={editor.initial.notes}
                    />
                  </label>
                  <Show when={error()}>{(message) => <p role="alert">{message()}</p>}</Show>
                  <div class="panabot-actions">
                    <Button disabled={busy()} type="button" variant="ghost" onClick={close}>
                      {t('common.cancel')}
                    </Button>
                    <Button disabled={busy()} type="submit">
                      {t('common.save')}
                    </Button>
                  </div>
                </form>
              </aside>
            )}
          </Show>
        </div>
      </div>
    </section>
  );
}
