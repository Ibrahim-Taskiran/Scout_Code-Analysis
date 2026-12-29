import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { errorText, useLanguage } from './LanguageContext';

const AnalysisContext = createContext(null);

export const AnalysisProvider = ({ children }) => {
  const { t, language } = useLanguage();
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progress, setProgress] = useState({ percent: 0 });
  const [mode, setMode] = useState(null);
  const [error, setError] = useState(null);
  const [completedResults, setCompletedResults] = useState(null);

  // Poll background status on mount
  useEffect(() => {
    if (!window.electronAPI) return;

    // Check initial running status
    window.electronAPI.getAnalysisStatus().then((res) => {
      if (res && res.isAnalyzing) {
        setIsAnalyzing(true);
        if (res.progress) setProgress(res.progress);
        setMode(res.mode);
      }
    }).catch(console.error);

    const removeProgress = window.electronAPI.onAnalysisProgress((data) => {
      setIsAnalyzing(true);
      setProgress(data);
    });

    const removeComplete = window.electronAPI.onAnalysisComplete((data) => {
      setIsAnalyzing(false);
      setCompletedResults(data);
    });

    const removeError = window.electronAPI.onAnalysisError((data) => {
      setIsAnalyzing(false);
      setError(data.error);
    });

    return () => {
      removeProgress();
      removeComplete();
      removeError();
    };
  }, []);

  const startAnalysis = useCallback(async (config) => {
    setError(null);
    setCompletedResults(null);
    setIsAnalyzing(true);
    setMode(config.mode);
    setProgress({ phase: 'scanning', percent: 0 });
    try {
      await window.electronAPI.startAnalysis({ ...config, language });
    } catch (err) {
      setIsAnalyzing(false);
      setError(err.message);
    }
  }, [language]);

  const cancelAnalysis = useCallback(async () => {
    try {
      await window.electronAPI.cancelAnalysis();
      setIsAnalyzing(false);
    } catch (err) {
      console.error('Failed to cancel analysis:', err);
    }
  }, []);

  const clearCompletedResults = useCallback(() => {
    setCompletedResults(null);
  }, []);

  return (
    <AnalysisContext.Provider
      value={{
        isAnalyzing,
        progress,
        mode,
        error: error && errorText(t, error),
        completedResults,
        startAnalysis,
        cancelAnalysis,
        clearCompletedResults,
      }}
    >
      {children}
    </AnalysisContext.Provider>
  );
};

export const useAnalysisContext = () => useContext(AnalysisContext);
