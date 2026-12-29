import React, { createContext, useContext, useState, useEffect } from 'react';
import i18n from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import tr from '../locales/tr.json';
import en from '../locales/en.json';

i18n.use(initReactI18next).init({
  resources: {
    tr: { translation: tr },
    en: { translation: en },
  },
  lng: localStorage.getItem('scout_lang') || 'tr',
  fallbackLng: 'tr',
  interpolation: { escapeValue: false },
});

const LanguageContext = createContext();

/** Text of an error from the main process. Electron wraps it as "Error invoking remote method 'x': Error: code". */
export const errorText = (t, message) => {
  const code = message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  return t(`errors.${code}`, { defaultValue: code });
};

export const LanguageProvider = ({ children }) => {
  const [language, setLanguageState] = useState(i18n.language);

  useEffect(() => {
    const handleLangChange = (lng) => {
      setLanguageState(lng);
      document.documentElement.lang = lng;
    };
    i18n.on('languageChanged', handleLangChange);
    document.documentElement.lang = i18n.language; // uppercase text depends on it: i becomes İ in Turkish
    return () => i18n.off('languageChanged', handleLangChange);
  }, []);

  const setLanguage = (lang) => {
    i18n.changeLanguage(lang);
    setLanguageState(lang);
    localStorage.setItem('scout_lang', lang);
  };

  return (
    <LanguageContext.Provider value={{ language, setLanguage }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  const { t, i18n: currentI18n } = useTranslation();
  return {
    ...context,
    t,
    language: currentI18n.language || context?.language || 'tr',
  };
};
