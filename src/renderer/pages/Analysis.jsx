import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import CategorySelector from '../components/CategorySelector';
import ProgressBar from '../components/ProgressBar';
import { useAnalysis } from '../hooks/useAnalysis';
import { useLanguage } from '../contexts/LanguageContext';

const MODES = [
  { id: 'quick', icon: '🚀', color: '#00E676', background: 'rgba(0, 230, 118, 0.12)' },
  { id: 'publish', icon: '📢', color: '#448AFF', background: 'rgba(68, 138, 255, 0.12)' },
  { id: 'changes', icon: '🔀', color: '#E040FB', background: 'rgba(224, 64, 251, 0.12)' },
  { id: 'fast', icon: '⚡', color: '#FFD600', background: 'rgba(255, 214, 0, 0.12)' },
  { id: 'deep', icon: '🔍', color: 'var(--primary)', background: 'rgba(255, 0, 0, 0.15)' },
];

export default function Analysis() {
  const [folderPath, setFolderPath] = useState('');
  const [branches, setBranches] = useState([]);
  const [base, setBase] = useState('');
  const [mode, setMode] = useState('deep'); // default to deep as in docs
  const [categories, setCategories] = useState(['security', 'performance', 'codeQuality', 'testCoverage', 'architecture']);

  const navigate = useNavigate();
  const { isAnalyzing, mode: runningMode, progress, error, completedResults, startAnalysis, cancelAnalysis, clearCompletedResults } = useAnalysis();
  const { t } = useLanguage();

  useEffect(() => {
    if (completedResults) {
      const targetId = completedResults.projectId;
      clearCompletedResults();
      navigate(`/results/${targetId}`);
    }
  }, [completedResults, navigate, clearCompletedResults]);

  const handleSelectFolder = async () => {
    if (!window.electronAPI) return;
    const res = await window.electronAPI.selectFolder();
    if (!res.canceled && res.filePath) {
      setFolderPath(res.filePath);
      const found = await window.electronAPI.getBranches(res.filePath);
      setBranches(found);
      setBase(found[0]);
    }
  };

  const handleStart = async () => {
    startAnalysis({ folderPath, mode, categories, base });
  };

  const canStart = folderPath
    && (mode === 'publish' || categories.length > 0)
    && (mode !== 'changes' || base);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      {/* Top Header Navbar */}
      <header className="top-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '24px' }}>
          <span style={{ fontSize: '1.4rem', fontWeight: 800, letterSpacing: '-0.02em' }}>Local AI Architect</span>
          <div style={{ display: 'flex', gap: '16px', fontSize: '0.9rem' }} className="text-muted">
            <span onClick={() => navigate('/')} style={{ cursor: 'pointer' }}>{t('nav.overview')}</span>
            <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{t('nav.analysisEngine')}</span>
            <span onClick={() => navigate('/settings')} style={{ cursor: 'pointer' }}>{t('nav.settings')}</span>
          </div>
        </div>
        {!isAnalyzing && (
          <button className="btn btn-primary" disabled={!canStart} onClick={handleStart}>
            {t('nav.runScan')}
          </button>
        )}
      </header>

      {/* Main Content Area */}
      <div className="animate-fade-in" style={{ padding: '24px', flex: 1, display: 'flex', flexDirection: 'column', gap: '24px', maxWidth: '1000px', margin: '0 auto', width: '100%' }}>
        {!isAnalyzing ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div>
              <h1 style={{ fontSize: '1.8rem', fontWeight: 800 }}>{t('analysis.startTitle')}</h1>
              <p className="text-muted">{t('analysis.startSubtitle')}</p>
            </div>

            {/* Step 1: Folder Selection */}
            <div className="card" style={{ backgroundColor: 'var(--surface-low)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <h3 style={{ fontSize: '1.1rem', fontWeight: 800 }}>{t('analysis.step1Title')}</h3>
              <div style={{ display: 'flex', gap: '12px' }}>
                <input
                  className="input font-mono"
                  value={folderPath}
                  readOnly
                  placeholder={t('analysis.noFolder')}
                />
                <button className="btn btn-secondary" onClick={handleSelectFolder} style={{ flexShrink: 0 }}>
                  {t('analysis.browseFolder')}
                </button>
              </div>
            </div>

            {/* Step 2: Mode Selection */}
            <div className="card" style={{ backgroundColor: 'var(--surface-low)', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <h3 style={{ fontSize: '1.1rem', fontWeight: 800 }}>{t('analysis.step2Title')}</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px' }}>
                {MODES.map(({ id, icon, color, background }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={mode === id}
                    onClick={() => setMode(id)}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      padding: '20px',
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: mode === id ? background : 'var(--surface-highest)',
                      border: mode === id ? `2px solid ${color}` : '1px solid var(--glass-border)',
                      color: 'inherit',
                      font: 'inherit',
                      textAlign: 'left',
                      cursor: 'pointer',
                      transition: 'all 0.2s ease-in-out',
                      minHeight: '130px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', gap: '8px' }}>
                      <span style={{ fontWeight: 800, fontSize: '1.05rem', color }}>{icon} {t(`modes.${id}`)}</span>
                      <span className="badge badge-gray font-mono" style={{ flexShrink: 0 }}>{t(`analysis.${id}Badge`)}</span>
                    </div>
                    <p className="text-muted" style={{ fontSize: '0.85rem', lineHeight: 1.4, margin: 0 }}>{t(`analysis.${id}Desc`)}</p>
                  </button>
                ))}
              </div>
              {mode === 'changes' && (
                <label style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '0.9rem' }}>
                  {t('analysis.baseBranch')}
                  {branches.length > 0 ? (
                    <select className="select font-mono" style={{ width: 'auto' }} value={base} onChange={(e) => setBase(e.target.value)}>
                      {branches.map((name) => <option key={name}>{name}</option>)}
                    </select>
                  ) : <span className="text-muted">{t('analysis.notGit')}</span>}
                </label>
              )}
            </div>

            {/* Step 3: Category Selection */}
            {mode !== 'publish' && (
              <div className="card" style={{ backgroundColor: 'var(--surface-low)' }}>
                <CategorySelector selectedCategories={categories} onChange={setCategories} />
              </div>
            )}
          </div>
        ) : (
          /* Progress View */
          <ProgressBar
            {...progress}
            onCancel={cancelAnalysis}
            mode={runningMode}
          />
        )}

        {error && (
          <div className="card" style={{ borderColor: 'var(--primary)', color: 'var(--primary)' }}>
            ⚠️ {t('errors.title')}: {error}
          </div>
        )}
      </div>

      {/* Footer Metric Bar */}
      <footer className="footer-bar font-mono">
        <div style={{ display: 'flex', gap: '20px', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--primary)' }} />
            <span>{t('analysis.statusReady')}</span>
          </div>
          <span>{t('analysis.engineActive')}</span>
        </div>
        <div>v{__APP_VERSION__}</div>
      </footer>
    </div>
  );
}
