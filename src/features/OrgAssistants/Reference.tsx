import {
  MAX_ASSISTANT_SOURCE_LENGTH,
  validAssistantSource,
} from '@lobechat/utils/orgAssistantSource';
import { Button, Flexbox, Text, TextArea } from '@lobehub/ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { readReferenceFile } from './sourceFile';
import type { Settings } from './types';

interface ReferenceProps {
  draft: Settings;
  onBusy: (busy: boolean) => void;
  update: (patch: Partial<Settings>) => void;
}

export function Reference({ draft, onBusy, update }: ReferenceProps) {
  const { t } = useTranslation('orgAssistants');
  const fileInput = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const replace = (source: string) => {
    update({ source, sourceApproved: false });
    setFailed(false);
    setPreview('');
    onBusy(false);
  };
  const load = async (file: File) => {
    setBusy(true);
    onBusy(true);
    setFailed(false);
    try {
      setPreview(await readReferenceFile(file));
    } catch {
      setFailed(true);
      onBusy(false);
    } finally {
      setBusy(false);
    }
  };
  const invalid =
    !validAssistantSource(draft.source) || Boolean(draft.source && !draft.source.trim());
  return (
    <Flexbox gap={8}>
      <label>
        {t('source')}
        <TextArea
          aria-invalid={invalid}
          dir="auto"
          disabled={busy || !!preview}
          maxLength={MAX_ASSISTANT_SOURCE_LENGTH}
          rows={4}
          value={draft.source}
          onChange={(e) => replace(e.target.value)}
        />
      </label>
      <Text type="secondary">{t('sourceHint')}</Text>
      <Text type="secondary">{t('sourceFormat')}</Text>
      {failed || invalid ? (
        <Text role="alert" type="danger">
          {t('sourceError')}
        </Text>
      ) : null}
      <input
        hidden
        accept=".md,.txt,text/markdown,text/plain"
        ref={fileInput}
        type="file"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void load(file);
        }}
      />
      {preview ? (
        <Flexbox gap={8}>
          <label>
            {t('sourcePreview')}
            <TextArea readOnly dir="auto" rows={6} value={preview} />
          </label>
          <Flexbox horizontal gap={8} wrap="wrap">
            <Button onClick={() => replace(preview)}>{t('sourceApply')}</Button>
            <Button
              onClick={() => {
                setPreview('');
                onBusy(false);
              }}
            >
              {t('cancel')}
            </Button>
          </Flexbox>
        </Flexbox>
      ) : (
        <Flexbox align="start">
          <Button disabled={busy} loading={busy} onClick={() => fileInput.current?.click()}>
            {t('sourceImport')}
          </Button>
        </Flexbox>
      )}
      {draft.source && !preview && !invalid && (
        <label>
          <input
            checked={!!draft.sourceApproved}
            disabled={busy}
            type="checkbox"
            onChange={(event) => update({ sourceApproved: event.target.checked })}
          />{' '}
          {t('sourceConfirm')}
        </label>
      )}
    </Flexbox>
  );
}
