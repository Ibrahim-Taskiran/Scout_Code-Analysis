'use strict';

const i18n = require('i18next').createInstance();

i18n.init({
  resources: {
    tr: { translation: require('../renderer/locales/tr.json') },
    en: { translation: require('../renderer/locales/en.json') },
  },
  fallbackLng: 'tr',
  interpolation: { escapeValue: false },
  initAsync: false,
});

/** Text of the shared locale files for the main process. */
function t(language, key, params) {
  return i18n.t(key, { lng: language, ...params });
}

module.exports = { t };
