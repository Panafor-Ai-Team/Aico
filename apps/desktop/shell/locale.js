// The Electron shell runs before the renderer and its i18n provider exist.
const translations = require('./update/strings.json');

const getShellLocale = (locale = 'en-US') => {
  const base = locale.toLowerCase().split(/[-_]/)[0];
  const language = Object.keys(translations).find((key) => key.startsWith(base + '-')) ?? 'en-US';
  return { language, strings: translations[language] };
};

module.exports = { getShellLocale };
