import { validAssistantSource } from '@lobechat/utils/orgAssistantSource';
import { Button, Flexbox, Input, Select, Text, TextArea } from '@lobehub/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Action } from '@/features/OrgWorkspace/Controls';
import { lambdaClient } from '@/libs/trpc/client';

import { Reference } from './Reference';
import type { Assistant, LibraryProps, Settings, Template } from './types';

// These are Persian starter prompts, independent of the editor's UI language.
const templates: Record<Template, [Settings['category'], string]> = {
  sales: [
    'sales_support',
    'نیاز مشتری را با پرسش‌های کوتاه روشن کن. پیشنهاد فروش و پیام پیگیری بنویس. قیمت، تخفیف یا تعهدی را که تأیید نشده است وعده نده.',
  ],
  support: [
    'sales_support',
    'مشکل مشتری را خلاصه کن، گام‌های رفع مشکل را به ترتیب پیشنهاد بده و اگر راه‌حل مطمئن نیست، اطلاعات لازم برای ارجاع به پشتیبانی را فهرست کن.',
  ],
  marketing: [
    'marketing',
    'با توجه به مخاطب و هدف، سه پیشنهاد برای عنوان و متن کوتاه تبلیغاتی بنویس. برای هر پیشنهاد یک دعوت به اقدام مشخص کن و ادعاهای تأییدنشده را حذف کن.',
  ],
  hr: [
    'hr',
    'برای فرایندهای منابع انسانی پیش‌نویس روشن و محترمانه تهیه کن. اطلاعات شخصی غیرضروری را حذف کن و سیاست‌های تأییدنشده را به‌عنوان پرسش مطرح کن.',
  ],
  correspondence: [
    'correspondence',
    'موضوع، مخاطب و نتیجهٔ مورد انتظار را روشن کن. نامه یا ایمیلی موجز، رسمی و روان با عنوان و اقدام بعدی مشخص بنویس.',
  ],
  spreadsheets: [
    'data_analysis',
    'نام ستون‌ها و نتیجهٔ مورد انتظار را بپرس. فرمول مناسب صفحه‌گسترده، یک مثال و روشی برای بررسی نتیجه ارائه کن. دادهٔ ناموجود را فرض نکن.',
  ],
  meetings: [
    'correspondence',
    'یادداشت‌های جلسه را به تصمیم‌ها، کارهای بعدی و پرسش‌های باز تقسیم کن. برای هر کار، مسئول و مهلت ذکرشده را بنویس و موارد نامشخص را مشخص کن.',
  ],
};

export const Editor = ({
  assistant,
  source = '',
  library,
  orgId,
  refresh,
  close,
}: LibraryProps & { assistant?: Assistant; source?: string; close: () => void }) => {
  const { t } = useTranslation('orgAssistants');
  const [reviewing, setReviewing] = useState(false);
  const [draft, setDraft] = useState<Settings>(() =>
    assistant?.settings
      ? ({ ...assistant.settings, source } as Settings)
      : {
          name: '',
          model: library.models[0] ?? '',
          instructions: '',
          source: '',
          template: null,
          category: 'general',
        },
  );
  const update = (patch: Partial<Settings>) => setDraft((prev) => ({ ...prev, ...patch }));
  const available = library.models.includes(draft.model);
  return (
    <Flexbox gap={12}>
      {!assistant && (
        <Select
          label={t('template')}
          options={Object.keys(templates).map((key) => ({ label: t(key as Template), value: key }))}
          placeholder={t('blank')}
          value={draft.template}
          onChange={(value) => {
            if (typeof value !== 'string' || !(value in templates)) return;
            const template = value as Template;
            const [category, instructions] = templates[template];
            update({ category, instructions, name: t(template), template });
          }}
        />
      )}
      <label>
        {t('name')}
        <Input
          dir="auto"
          maxLength={100}
          value={draft.name}
          onChange={(e) => update({ name: e.target.value })}
        />
      </label>
      <Select
        showSearch
        label={t('model')}
        options={library.models.map((id) => ({ label: id, value: id }))}
        value={draft.model}
        onChange={(value) => {
          if (typeof value === 'string') update({ model: value });
        }}
      />
      {!available && <Text role="alert">{t('noModels')}</Text>}
      <label>
        {t('instructions')}
        <TextArea
          dir="auto"
          maxLength={8000}
          rows={5}
          value={draft.instructions}
          onChange={(e) => update({ instructions: e.target.value })}
        />
      </label>
      <Reference draft={draft} update={update} onBusy={setReviewing} />
      <Flexbox horizontal gap={8}>
        <Action
          primary
          confirmation={source && source !== draft.source ? t('sourceReplaceConfirm') : undefined}
          refresh={refresh}
          action={() =>
            lambdaClient.organization.changeOrgAssistant.mutate(
              assistant
                ? {
                    orgId,
                    kind: 'edit',
                    id: assistant.id,
                    version: assistant.version,
                    settings: draft,
                  }
                : { orgId, kind: 'create', settings: draft },
            )
          }
          disabled={
            !available ||
            !draft.name.trim() ||
            !draft.instructions.trim() ||
            reviewing ||
            !validAssistantSource(draft.source) ||
            Boolean(draft.source && (!draft.source.trim() || !draft.sourceApproved))
          }
          onSaved={close}
        >
          {t('save')}
        </Action>
        <Button onClick={close}>{t('cancel')}</Button>
      </Flexbox>
    </Flexbox>
  );
};
