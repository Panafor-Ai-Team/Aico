import i18next from 'i18next';
import { describe, expect, it } from 'vitest';

import enModels from '../../../locales/en-US/models.json';
import fa from '../../../locales/fa-IR/chat.json';
import faModels from '../../../locales/fa-IR/models.json';
import fr from '../../../locales/fr-FR/chat.json';
import frModels from '../../../locales/fr-FR/models.json';
import { brandingVariables } from './brandPostProcessor';

describe('visible migration labels', () => {
  it('renders the French actions and schedule without fallback or interpolation markers', async () => {
    const instance = i18next.createInstance();
    await instance.init({
      lng: 'fr-FR',
      fallbackLng: 'fa-IR',
      keySeparator: false,
      interpolation: { defaultVariables: brandingVariables('fr-FR') },
      resources: { 'fr-FR': { translation: fr }, 'fa-IR': { translation: fa } },
    });
    expect(instance.t('shareModal.options.skillMessages')).toBe('Messages des outils');
    expect(instance.t('workingPanel.files.download.action')).toBe('Télécharger');
    expect(instance.t('heteroAgent.executionTarget.selectRequired.title')).toBe(
      'Aucun environnement d’exécution sélectionné',
    );
    expect(instance.t('createModal.skillSuggestion.actions.tryInLobeAI')).toBe(
      'Utiliser dans Pana Help',
    );
    expect(instance.t('taskSchedule.summary.hourly')).toBe('Chaque heure');
    expect(instance.t('taskSchedule.summary.everyNHours', { count: 3 })).toBe(
      'Toutes les 3 heures',
    );
    expect(instance.t('taskSchedule.summary.hourlyAtMinute', { minute: '05' })).toContain('05');
  });

  it.each(['deepseek-v4.1-flash-1017.description', 'google/gemini-embedding-2.description'])(
    'localizes %s',
    (key) => {
      for (const model of [enModels, faModels, frModels])
        expect(Object.hasOwn(model, key)).toBe(true);
    },
  );
});
