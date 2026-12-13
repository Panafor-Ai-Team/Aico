import { readFile } from 'node:fs/promises';

const branding = JSON.parse(
  await readFile(new URL('../src/common/branding.json', import.meta.url), 'utf8'),
);
const prefix = 'startupUpdate.';

export const buildShellStrings = async (brandName = branding.name) => {
  const result = {};
  for (const language of ['en-US', 'fa-IR', 'fr-FR', 'zh-CN']) {
    const file = new URL(`../../../locales/${language}/electron.json`, import.meta.url);
    const messages = JSON.parse(await readFile(file, 'utf8'));
    const appName =
      language === 'fa-IR' && brandName === branding.name ? branding.nameFa : brandName;
    result[language] = { appName };
    for (const [key, value] of Object.entries(messages)) {
      if (key.startsWith(prefix))
        result[language][key.slice(prefix.length)] = value.replaceAll('{{appName}}', () => appName);
    }
  }
  return result;
};
