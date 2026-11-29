import type { FilePreview, StoredFileRow } from '@openbot/contracts/ipc';
import { Button } from '@openbot/ui';
import FilePreviewPanel from '@openbot/ui/features/conversation/FilePreviewPanel';
import { FileList } from '@openbot/ui/features/files/FileList';
import { PageHeader } from '@openbot/ui/features/window/PageHeader';
import { useText } from '@openbot/ui/text';
import { createMemo, createSignal, onCleanup, Show } from 'solid-js';

import type { PanabotAttachment } from '../src/common/panabot/contracts';
import type { EmbeddedWorkspace, WorkspaceAction } from './contract';
import { agentProfile, attachment } from './presentation';

type FileKind = 'attachment' | 'report';
interface Props {
  request: (action: WorkspaceAction) => Promise<unknown>;
  state: EmbeddedWorkspace;
}
const mimeByExtension: Record<string, string> = {
  csv: 'text/csv',
  json: 'application/json',
  log: 'text/plain',
  md: 'text/markdown',
  tsv: 'text/tab-separated-values',
  txt: 'text/plain',
};
function fileRow(file: PanabotAttachment, kind: FileKind, botId: string | null): StoredFileRow {
  return {
    ...attachment(file),
    agentId: botId,
    conversation: null,
    createdAt: new Date(file.createdAt).toISOString(),
    deletable: false,
    id: kind + '/' + file.id,
    messageId: null,
    mimeType: mimeByExtension[file.name.split('.').at(-1)?.toLowerCase() ?? ''] ?? 'text/plain',
    source: kind === 'report' ? 'generated' : 'attachment',
    status: 'available',
  };
}
function identity(row: StoredFileRow) {
  return {
    id: row.id.slice(row.id.indexOf('/') + 1),
    kind: row.source === 'generated' ? ('report' as const) : ('attachment' as const),
  };
}

export function FilesView(props: Props) {
  const { t, format } = useText();
  const [selection, setSelection] = createSignal<{
    row: StoredFileRow;
    preview: FilePreview;
    truncatedAt: number | null;
  } | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [reading, setReading] = createSignal(false);
  const [picking, setPicking] = createSignal(false);
  const [width, setWidth] = createSignal(440);
  const [wrap, setWrap] = createSignal(true);
  let load = 0;
  let live = true;
  onCleanup(() => {
    live = false;
    load++;
  });
  const agents = createMemo(() => props.state.snapshot.bots.map(agentProfile));
  const files = createMemo(() => {
    const snapshot = props.state.snapshot;
    const owners = new Map(snapshot.runs.map((run) => [run.id, run.botId]));
    return [
      ...snapshot.attachments.map((item) => fileRow(item, 'attachment', null)),
      ...snapshot.artifacts.map((item) => fileRow(item, 'report', owners.get(item.runId) ?? null)),
    ];
  });
  const close = () => {
    load++;
    setSelection(null);
    setReading(false);
    setError(null);
  };
  const choose = async () => {
    if (picking()) return;
    setPicking(true);
    setError(null);
    try {
      await props.request({ type: 'attach' });
    } catch {
      if (live) setError(t('conversation.tasks.error.send'));
    } finally {
      if (live) setPicking(false);
    }
  };
  const save = async (row: StoredFileRow) => {
    try {
      await props.request({ type: 'saveFileCopy', ...identity(row) });
    } catch {
      if (live) setError(t('files.library.saveFailed', { count: 1 }));
    }
  };
  const show = async (row: StoredFileRow) => {
    const token = ++load;
    setReading(true);
    setError(null);
    setSelection(null);
    try {
      const value = await props.request({ type: 'previewFile', ...identity(row) });
      if (!live || token !== load) return;
      if (
        !value ||
        typeof value !== 'object' ||
        !('text' in value) ||
        typeof value.text !== 'string' ||
        !('truncated' in value) ||
        typeof value.truncated !== 'boolean'
      )
        throw new Error('PANABOT_INVALID_PREVIEW');
      const preview: FilePreview = {
        name: row.name,
        size: row.size,
        mimeType: row.mimeType,
        previewKind: row.mimeType === 'text/markdown' ? 'markdown' : 'text',
        bytes: new TextEncoder().encode(value.text),
      };
      setSelection({ preview, row, truncatedAt: value.truncated ? value.text.length : null });
    } catch {
      if (live && token === load) setError(t('preview.unavailable'));
    } finally {
      if (live && token === load) setReading(false);
    }
  };
  const openExternal = async (url: string) => {
    try {
      await props.request({ type: 'openExternal', url });
    } catch {
      if (live) setError(t('preview.unavailable'));
    }
  };
  const openArtifact = async (row: StoredFileRow) => {
    if (row.source !== 'generated') return;
    try {
      await props.request({ type: 'openArtifact', id: identity(row).id });
    } catch {
      if (live) setError(t('preview.unavailable'));
    }
  };
  return (
    <section
      aria-label={t('files.library.title')}
      class="conversation-panel library-page"
      style={{ 'width': '100%', 'min-width': 0, 'display': 'flex', 'flex-direction': 'row' }}
    >
      <div
        style={{
          'flex': '1',
          'min-width': 0,
          'overflow': 'auto',
          'padding': 'var(--space-4, 16px)',
        }}
      >
        <PageHeader hostName={props.state.workspace} title={t('files.library.title')}>
          <Button
            disabled={picking()}
            size="sm"
            type="button"
            variant="outline"
            onClick={() => void choose()}
          >
            {t('composer.add.files')}
          </Button>
        </PageHeader>
        <Show when={error()}>{(message) => <p role="alert">{message()}</p>}</Show>
        <Show when={reading()}>
          <p role="status">{t('common.loading')}</p>
        </Show>
        <FileList
          groupByDay
          agents={agents()}
          canDelete={false}
          files={files()}
          label={t('files.library.title')}
          opensFiles={false}
          showConversation={false}
          folderLabel={(row) =>
            t(
              row.source === 'generated'
                ? 'files.category.generated'
                : 'files.category.attachments',
            )
          }
          onPreview={(row) => void show(row)}
          onAction={(row, action) => {
            if (action === 'download') return save(row);
          }}
        />
        <Show when={selection()?.truncatedAt != null}>
          <p role="status">
            {t('preview.truncated', { limit: format.number(selection()?.truncatedAt ?? 0) })}
          </p>
        </Show>
      </div>
      <Show when={selection()}>
        {(current) => (
          <FilePreviewPanel
            agents={agents()}
            allowExternalOpen={current().row.source === 'generated'}
            fileKey={current().row.id}
            maxWidth={() => Math.max(300, window.innerWidth - 260)}
            preview={current().preview}
            readWidth={width}
            readWrapLines={wrap}
            remoteContent={false}
            onClose={close}
            onDownload={() => void save(current().row)}
            onOpenExternally={() => void openArtifact(current().row)}
            onOpenLink={(url) => void openExternal(url)}
            onOpenSharedFile={() => setError(t('preview.unavailable'))}
            onResetWidth={() => setWidth(440)}
            onResizeEnd={setWidth}
            onWidthChange={setWidth}
            onWrapLinesChange={setWrap}
          />
        )}
      </Show>
    </section>
  );
}
