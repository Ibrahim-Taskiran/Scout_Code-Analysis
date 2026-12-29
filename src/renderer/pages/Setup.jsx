import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorText, useLanguage } from '../contexts/LanguageContext';

export default function Setup() {
  const [status, setStatus] = useState('checking'); // checking, missing, installing, done
  const [message, setMessage] = useState({ key: 'setup.checking' });
  const navigate = useNavigate();
  const { t } = useLanguage();

  useEffect(() => {
    if (!window.electronAPI) return;

    checkStatus();
    return window.electronAPI.onOllamaInstallProgress(({ step, ...params }) => {
      setMessage({ key: `setup.${step}`, params });
    });
  }, []);

  const finish = () => {
    setStatus('done');
    setMessage({ key: 'setup.ready' });
    setTimeout(() => navigate('/'), 1500);
  };

  const checkStatus = async () => {
    const { running } = await window.electronAPI.checkOllama();
    if (running) return finish();
    setStatus('missing');
    setMessage({ key: 'setup.missing' });
  };

  const handleStartSetup = async () => {
    setStatus('installing');
    try {
      await window.electronAPI.installOllama();
      finish();
    } catch (err) {
      setStatus('missing');
      setMessage({ error: err.message });
    }
  };

  return (
    <div
      style={{
        height: '100vh',
        width: '100vw',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--bg-primary)',
        padding: '20px',
      }}
    >
      <div
        className="card animate-fade-in"
        style={{
          maxWidth: '520px',
          width: '100%',
          textAlign: 'center',
          padding: '40px 30px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '20px',
        }}
      >
        <div
          style={{
            width: '80px',
            height: '80px',
            borderRadius: '24px',
            background: 'var(--accent-gradient)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '2.5rem',
            boxShadow: 'var(--shadow-glow)',
          }}
        >
          🔍
        </div>

        <div>
          <h1 className="title-gradient" style={{ fontSize: '1.8rem', fontWeight: 800 }}>
            Scout Code Analysis
          </h1>
          <p className="text-muted" style={{ fontSize: '0.95rem', marginTop: '6px' }}>
            {t('setup.subtitle')}
          </p>
        </div>

        <div
          style={{
            width: '100%',
            padding: '16px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-secondary)',
            border: '1px solid var(--glass-border)',
            fontSize: '0.9rem',
          }}
        >
          {message.error ? errorText(t, message.error) : t(message.key, message.params)}
        </div>

        {status === 'missing' && (
          <>
            <button className="btn btn-primary" onClick={handleStartSetup} style={{ width: '100%', padding: '14px' }}>
              {t('setup.startSetup')}
            </button>
            <button className="btn btn-secondary" onClick={() => navigate('/')} style={{ width: '100%', padding: '14px' }}>
              {t('setup.skip')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
