import { Flexbox, Text } from '@lobehub/ui';
import { Button, Input } from '@lobehub/ui/base-ui';
import { FileTextIcon, PaperclipIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  getPanabotBridge,
  type PanabotAttachment,
  type PanabotScope,
  type PanabotSnapshot,
} from '../bridge';
import { styles } from '../styles';

type Kind = 'attachment' | 'report';
type Item = PanabotAttachment & { kind: Kind };
type Preview = { text: string; truncated: boolean };

export function FileLibrary({
  attachFile,
  onAttach,
  openArtifact,
  scope,
  snapshot,
}: {
  attachFile: () => Promise<PanabotAttachment | null | undefined>;
  onAttach?: (file: PanabotAttachment) => void;
  openArtifact: (id: string) => Promise<void>;
  scope: PanabotScope;
  snapshot: PanabotSnapshot;
}) {
  const { t } = useTranslation('panabot');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Item>();
  const [preview, setPreview] = useState<Preview>();
  const [failed, setFailed] = useState(false);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const files: Item[] = [
    ...snapshot.attachments.map((file) => ({ ...file, kind: 'attachment' as const })),
    ...snapshot.artifacts.map((file) => ({ ...file, kind: 'report' as const })),
  ].sort((a, b) => b.createdAt - a.createdAt);
  const shown = files.filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  const select = async (item: Item) => {
    const request = ++generation.current;
    setSelected(item);
    setPreview(undefined);
    setFailed(false);
    try {
      const result = await getPanabotBridge().previewFile({ id: item.id, kind: item.kind, scope });
      if (generation.current === request) setPreview(result);
    } catch {
      if (generation.current === request) setFailed(true);
    }
  };

  return (
    <Flexbox gap={12}>
      <label className={styles.field}>
        {t('library.search')}
        <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <Button
        icon={PaperclipIcon}
        onClick={async () => {
          const file = await attachFile();
          if (file) await select({ ...file, kind: 'attachment' });
        }}
      >
        {t('library.import')}
      </Button>
      {!shown.length && (
        <Text type="secondary">{t(query.trim() ? 'library.noMatches' : 'library.empty')}</Text>
      )}
      <ul className={styles.fileList}>
        {shown.map((file) => (
          <li key={file.id}>
            <Button
              aria-pressed={selected?.id === file.id}
              className={styles.bot}
              icon={FileTextIcon}
              type={selected?.id === file.id ? 'fill' : 'text'}
              onClick={() => void select(file)}
            >
              {file.name}
            </Button>
          </li>
        ))}
      </ul>
      {selected && (
        <section aria-label={t('library.preview')} className={styles.filePreview}>
          {failed ? (
            <Text role="alert" type="danger">
              {t('reason.file')}
            </Text>
          ) : preview ? (
            <pre className={styles.previewText} dir="auto">
              {preview.text}
            </pre>
          ) : (
            <Text role="status" type="secondary">
              {t('loading')}
            </Text>
          )}
          {preview?.truncated && <Text type="secondary">{t('library.truncated')}</Text>}
          {onAttach && selected.kind === 'attachment' && preview && (
            <Button icon={PaperclipIcon} onClick={() => onAttach(selected)}>
              {t('library.attach')}
            </Button>
          )}
          {selected.kind === 'report' && (
            <Button onClick={() => void openArtifact(selected.id)}>
              {t('library.openReport')}
            </Button>
          )}
        </section>
      )}
    </Flexbox>
  );
}
