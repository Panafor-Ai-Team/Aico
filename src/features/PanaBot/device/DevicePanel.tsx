import { Flexbox, Text } from '@lobehub/ui';
import { Button, Select } from '@lobehub/ui/base-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { PanabotScope, PanabotSnapshot } from '../bridge';
import { styles } from '../styles';
import { useDeviceFiles } from './useDeviceFiles';

export default function DevicePanel({
  refresh,
  scope,
  snapshot,
}: {
  refresh: () => Promise<void>;
  scope: PanabotScope;
  snapshot: PanabotSnapshot;
}) {
  const { t } = useTranslation('panabot');
  const [selected, setSelected] = useState('');
  const [reportId, setReportId] = useState('');
  const { attach, busy, capture, choose, exportReport, failure, folder, message } = useDeviceFiles(
    scope,
    refresh,
  );
  const file = folder?.files.find((item) => item.id === selected) ?? folder?.files[0];
  const report = snapshot.artifacts.find((item) => item.id === reportId) ?? snapshot.artifacts[0];

  return (
    <section className={styles.panel}>
      <Flexbox gap={16}>
        <h2 className={styles.subtitle}>{t('device.folder')}</h2>
        <div className={styles.row}>
          <Button disabled={busy} onClick={() => void choose()}>
            {t('device.choose')}
          </Button>
          {folder && <Text dir="auto">{folder.name}</Text>}
        </div>
        {folder && (
          <>
            <Text type="secondary">{t('device.folderHelp')}</Text>
            {file ? (
              <div className={styles.row}>
                <label className={styles.field}>
                  {t('device.textFile')}
                  <Select
                    options={folder.files.map((item) => ({ label: item.name, value: item.id }))}
                    value={file.id}
                    onChange={(value) => setSelected(String(value))}
                  />
                </label>
                <Button disabled={busy} onClick={() => void attach(file.id)}>
                  {t('device.import')}
                </Button>
              </div>
            ) : (
              <Text type="secondary">{t('device.empty')}</Text>
            )}
            {folder.truncated && <Text type="secondary">{t('device.truncated')}</Text>}
          </>
        )}
        <h2 className={styles.subtitle}>{t('device.reports')}</h2>
        {report ? (
          <div className={styles.row}>
            <label className={styles.field}>
              {t('device.report')}
              <Select
                options={snapshot.artifacts.map((item) => ({ label: item.name, value: item.id }))}
                value={report.id}
                onChange={(value) => setReportId(String(value))}
              />
            </label>
            <Button disabled={busy} onClick={() => void exportReport(report.id)}>
              {t('device.saveCopy')}
            </Button>
          </div>
        ) : (
          <Text type="secondary">{t('device.noReports')}</Text>
        )}
        <h2 className={styles.subtitle}>{t('device.screenshot')}</h2>
        <Text type="secondary">{t('device.captureHelp')}</Text>
        <div>
          <Button disabled={busy} onClick={() => void capture()}>
            {t('device.capture')}
          </Button>
        </div>
        {failure && (
          <Text role="alert" type="danger">
            {t(failure)}
            {failure === 'device.fileChanged' && (
              <Button disabled={busy} type="text" onClick={() => void choose()}>
                {t('device.chooseAgain')}
              </Button>
            )}
          </Text>
        )}
        {message && <Text role="status">{t(message.key, { name: message.name })}</Text>}
      </Flexbox>
    </section>
  );
}
