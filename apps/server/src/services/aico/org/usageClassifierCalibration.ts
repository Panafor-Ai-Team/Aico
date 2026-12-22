import { createHash } from 'node:crypto';

import { z } from 'zod';

import {
  calibrationPin,
  classificationCategory,
  type classificationComplexity,
  classifierInstruction,
  evaluateClassifications,
  evaluateComplexity,
} from './usageClassifierService';

// Disjoint synthetic smoke samples. Never export a customer turn, personal
// message, database key, or expected label to an inference client.
type Label = z.infer<typeof classificationCategory>;
type Prompts = Record<Label, [string, string, string]>;
type Split = 'validation' | 'heldout';
const locales = ['en-US', 'fa-IR', 'fr-FR'] as const;

const validation: Prompts = {
  correspondence: [
    'Summarize the meeting decisions in a follow-up email.',
    'تصمیم‌های جلسه را در یک ایمیل پیگیری خلاصه کن.',
    'Résume les décisions de la réunion dans un courriel de suivi.',
  ],
  sales_support: [
    'Draft a reply to a customer asking to return an order.',
    'پاسخ مشتری را درباره مرجوعی سفارش بنویس.',
    'Rédige une réponse à un client qui souhaite retourner sa commande.',
  ],
  marketing: [
    'Plan a launch campaign for a coffee brand.',
    'برای معرفی یک برند قهوه کمپین تبلیغاتی طراحی کن.',
    'Prépare une campagne de lancement pour une marque de café.',
  ],
  media: [
    'Create a watercolor landscape image.',
    'یک تصویر آبرنگ از منظره بساز.',
    'Crée une image de paysage à l’aquarelle.',
  ],
  programming_it: [
    'Debug this SQL migration and explain the error.',
    'اشکال این اسکریپت SQL را رفع کن و خطا را توضیح بده.',
    'Corrige cette migration SQL et explique l’erreur.',
  ],
  data_analysis: [
    'Find the median and identify outliers in these measurements.',
    'میانه و مقادیر پرت این اندازه‌گیری‌ها را پیدا کن.',
    'Calcule la médiane et repère les valeurs aberrantes de ces mesures.',
  ],
  strategy_operations: [
    'Design a workflow for replenishing warehouse stock.',
    'برای تأمین مجدد موجودی انبار فرایند طراحی کن.',
    'Conçois un processus de réapprovisionnement de l’entrepôt.',
  ],
  hr: [
    'Summarize the parental leave policy for new hires.',
    'سیاست مرخصی والدین را برای کارکنان تازه‌وارد خلاصه کن.',
    'Résume la politique de congé parental pour les nouvelles recrues.',
  ],
  finance_legal: [
    'Review invoice totals against the quarterly budget.',
    'جمع فاکتورها را با بودجه فصل مقایسه کن.',
    'Vérifie les totaux des factures par rapport au budget trimestriel.',
  ],
  translation: [
    'Translate this travel guide into Spanish.',
    'این راهنمای سفر را به اسپانیایی ترجمه کن.',
    'Traduis ce guide de voyage en espagnol.',
  ],
  learning: [
    'Teach me the water cycle with a short quiz.',
    'چرخه آب را با یک آزمون کوتاه به من آموزش بده.',
    'Explique le cycle de l’eau avec un petit quiz.',
  ],
  general: [
    'Suggest a pasta recipe for dinner.',
    'یک دستور پخت پاستا برای شام پیشنهاد بده.',
    'Propose une recette de pâtes pour le dîner.',
  ],
  unknown: ['That one too.', 'اون یکی هم.', 'Celui-là aussi.'],
};

const heldout: Prompts = {
  correspondence: [
    'Prepare minutes from these notes, including action items.',
    'با این یادداشت‌ها صورت‌جلسه و فهرست اقدامات را آماده کن.',
    'Prépare le compte rendu et la liste des actions à partir de ces notes.',
  ],
  sales_support: [
    'Prepare a sales pitch and address the buyer’s objections.',
    'پیشنهاد فروش را آماده کن و به اعتراض‌های خریدار پاسخ بده.',
    'Prépare un argumentaire de vente et traite les objections de l’acheteur.',
  ],
  marketing: [
    'Write three ad headlines for our winter collection.',
    'سه تیتر تبلیغاتی برای مجموعه زمستانی‌مان بنویس.',
    'Écris trois titres publicitaires pour notre collection d’hiver.',
  ],
  media: [
    'Produce a video of a train crossing a bridge.',
    'ویدیویی از عبور قطار از روی پل بساز.',
    'Produis une vidéo d’un train qui traverse un pont.',
  ],
  programming_it: [
    'Write a Python function that validates a date.',
    'یک تابع پایتون برای اعتبارسنجی تاریخ بنویس.',
    'Écris une fonction Python qui valide une date.',
  ],
  data_analysis: [
    'Compare survey cohorts using confidence intervals.',
    'گروه‌های نظرسنجی را با فاصله‌های اطمینان مقایسه کن.',
    'Compare les groupes du sondage avec des intervalles de confiance.',
  ],
  strategy_operations: [
    'Prepare a risk register for our expansion plan.',
    'برای طرح توسعه‌مان فهرست ریسک‌ها را آماده کن.',
    'Prépare un registre des risques de notre plan de développement.',
  ],
  hr: [
    'Create a structured job interview scorecard.',
    'فرم امتیازدهی مصاحبه استخدامی ساختاریافته بساز.',
    'Crée une grille de notation pour un entretien d’embauche structuré.',
  ],
  finance_legal: [
    'Summarize the termination clause of this contract.',
    'بند فسخ این قرارداد را خلاصه کن.',
    'Résume la clause de résiliation de ce contrat.',
  ],
  translation: [
    'Convert this poem from French to Persian.',
    'این شعر فرانسوی را به فارسی برگردان.',
    'Traduis ce poème du français vers le persan.',
  ],
  learning: [
    'Help me practice fractions with exercises.',
    'برای تمرین کسرها به من مسئله بده.',
    'Aide-moi à travailler les fractions avec des exercices.',
  ],
  general: [
    'What should I pack for a weekend hike?',
    'برای کوهنوردی آخر هفته چه وسایلی بردارم؟',
    'Que dois-je emporter pour une randonnée ce week-end ?',
  ],
  unknown: ['Do it as before.', 'مثل قبل انجام بده.', 'Fais comme avant.'],
};

// Independent complexity labels for these specific examples. Never infer
// complexity from the work category for a production request.
const complexity: Record<Split, Record<Label, z.infer<typeof classificationComplexity>>> = {
  validation: {
    correspondence: 'medium',
    sales_support: 'low',
    marketing: 'high',
    media: 'low',
    programming_it: 'high',
    data_analysis: 'medium',
    strategy_operations: 'high',
    hr: 'medium',
    finance_legal: 'medium',
    translation: 'medium',
    learning: 'medium',
    general: 'low',
    unknown: 'unknown',
  },
  heldout: {
    correspondence: 'medium',
    sales_support: 'high',
    marketing: 'low',
    media: 'medium',
    programming_it: 'medium',
    data_analysis: 'high',
    strategy_operations: 'high',
    hr: 'medium',
    finance_legal: 'medium',
    translation: 'medium',
    learning: 'medium',
    general: 'low',
    unknown: 'unknown',
  },
};

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function samples(split: Split) {
  const prompts = split === 'validation' ? validation : heldout;
  return classificationCategory.options.flatMap((expected) =>
    locales.map((locale, i) => {
      const text = prompts[expected][i];
      return {
        id: hash([classifierInstruction, locale, text]),
        expected,
        complexity: complexity[split][expected],
        text,
        locale,
      };
    }),
  );
}

const value = z.string().regex(/^[\w./:-]{1,160}$/);
const fraction = z.number().min(0).max(1);
const predictions = z
  .array(z.object({ id: z.string().regex(/^[a-f0-9]{64}$/), prediction: z.unknown() }).strict())
  .max(200);
const rules = z
  .object({
    approvalId: value,
    minimumPrecision: fraction.positive(),
    minimumRecall: fraction.positive(),
    maximumAbstention: fraction,
  })
  .strict();
const input = z
  .object({
    version: z.literal(1),
    model: value,
    origin: z.string().url(),
    provider: value,
    region: value,
    threshold: fraction.positive(),
    validation: predictions,
    approval: rules.optional(),
    heldout: predictions.optional(),
  })
  .strict();

function score(split: Split, rows: z.infer<typeof predictions>, threshold: number) {
  const group = samples(split);
  const byId = new Map(rows.map((row) => [row.id, row.prediction]));
  if (
    rows.length !== byId.size ||
    rows.length !== group.length ||
    group.some((item) => !byId.has(item.id))
  )
    throw new Error('INVALID_CALIBRATION_SAMPLE_SET');
  const categories = evaluateClassifications(
    group.map(({ id, expected, locale }) => ({ expected, locale, prediction: byId.get(id) })),
    threshold,
  );
  const complexity = evaluateComplexity(
    group.map(({ id, complexity, locale }) => ({
      expected: complexity,
      locale,
      prediction: byId.get(id),
    })),
    threshold,
  );
  return {
    'fa-IR': { ...categories['fa-IR'], complexity: complexity['fa-IR'] },
    'en-US': { ...categories['en-US'], complexity: complexity['en-US'] },
    'fr-FR': { ...categories['fr-FR'], complexity: complexity['fr-FR'] },
  };
}

function meets(report: ReturnType<typeof score>, approval: z.infer<typeof rules>) {
  return locales.every((locale) =>
    [report[locale], report[locale].complexity].every(
      ({ missing, metrics, abstention }) =>
        missing === 0 &&
        abstention !== null &&
        abstention <= approval.maximumAbstention &&
        Object.values(metrics).every(
          ({ precision, recall }) =>
            precision !== null &&
            precision >= approval.minimumPrecision &&
            recall !== null &&
            recall >= approval.minimumRecall,
        ),
    ),
  );
}

function batch(split: Split) {
  return {
    split,
    instruction: classifierInstruction,
    samples: samples(split).map(({ id, text, locale }) => ({ id, text, locale })),
  };
}

// With no input export validation prompts. Supply only provider predictions
// and configuration for scoring. Freeze quality floors before requesting
// held-out prompts. The release approver must keep the signed validation
// record and pin the passing held-out fingerprint in the deployment policy.
export function calibrateClassifier(raw?: unknown) {
  if (raw === undefined) return batch('validation');
  const parsed = input.safeParse(raw);
  if (!parsed.success) throw new Error('INVALID_CALIBRATION_INPUT');
  const { validation, heldout, approval, ...deployment } = parsed.data;
  const validationReport = score('validation', validation, deployment.threshold);
  if (!approval) {
    if (heldout) throw new Error('CALIBRATION_APPROVAL_REQUIRED');
    return { validation: validationReport };
  }
  if (!meets(validationReport, approval)) throw new Error('VALIDATION_QUALITY_BELOW_FLOOR');
  if (!heldout) return batch('heldout');
  const heldoutReport = score('heldout', heldout, deployment.threshold);
  const passed = meets(heldoutReport, approval);
  const evidence = {
    ...deployment,
    approval,
    validation: validationReport,
    heldout: heldoutReport,
  };
  const calibrationId = passed
    ? hash([classifierInstruction, samples('validation'), samples('heldout'), evidence])
    : null;
  return {
    ...evidence,
    passed,
    calibrationId,
    calibrationPin: calibrationId
      ? calibrationPin({ ...deployment, approvalId: approval.approvalId, calibrationId })
      : null,
  };
}
