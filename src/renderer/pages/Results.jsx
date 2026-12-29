import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import RadarChart from '../components/RadarChart';
import BarChart from '../components/BarChart';
import DiffViewer from '../components/DiffViewer';
import ChatbotPanel from '../components/ChatbotPanel';
import { useDatabase } from '../hooks/useDatabase';
import { errorText, useLanguage } from '../contexts/LanguageContext';

const CATEGORY_LIST = [
  { id: 'security', icon: '🔒', color: '#FF0000' },
  { id: 'performance', icon: '⚡', color: '#FFD600' },
  { id: 'codeQuality', icon: '🧹', color: '#00E676' },
  { id: 'testCoverage', icon: '🧪', color: '#448AFF' },
  { id: 'architecture', icon: '🏗️', color: '#E040FB' },
];

const SEVERITY_RANK = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

/**
 * Group issues inside a category into a 3-level hierarchy:
 * Category -> Main Sub-Category (e.g. input) -> Problem Group (e.g. eval()) -> Files List
 */
function groupSubCategories(items, categoryId) {
  const subCatGroups = {};

  items.forEach((item) => {
    const msg = (item.message || '').toLowerCase();
    let subName = 'general';

    if (categoryId === 'security') {
      if (msg.includes('validation') || msg.includes('sql') || msg.includes('injection') || msg.includes('input')) {
        subName = 'input';
      } else if (msg.includes('error') || msg.includes('exception') || msg.includes('try') || msg.includes('catch') || msg.includes('handling')) {
        subName = 'errors';
      } else if (msg.includes('eval') || msg.includes('secret') || msg.includes('password') || msg.includes('parola') || msg.includes('anahtar') || msg.includes('key') || msg.includes('.env') || msg.includes('console')) {
        subName = 'secrets';
      }
    } else if (categoryId === 'performance') {
      if (msg.includes('loop') || msg.includes('döngü') || msg.includes('transform') || msg.includes('efficient')) {
        subName = 'loops';
      } else if (msg.includes('memory') || msg.includes('senkron') || msg.includes('cache') || msg.includes('sync') || msg.includes('fs.')) {
        subName = 'memory';
      }
    } else if (categoryId === 'codeQuality') {
      if (msg.includes('fonksiyon') || msg.includes('function') || msg.includes('length')) {
        subName = 'functions';
      } else if (msg.includes('tekrar') || msg.includes('duplicat')) {
        subName = 'duplication';
      } else if (msg.includes('import') || msg.includes(' unused') || msg.includes('kullanılmayan')) {
        subName = 'unused';
      }
    } else if (categoryId === 'architecture') {
      if (msg.includes('dependency') || msg.includes('döngüsel') || msg.includes('circular')) {
        subName = 'dependencies';
      } else if (msg.includes('readme') || msg.includes('dosya') || msg.includes('adlandırma')) {
        subName = 'layout';
      }
    }

    if (!subCatGroups[subName]) {
      subCatGroups[subName] = {
        name: subName,
        totalCount: 0,
        problemMap: {},
      };
    }

    subCatGroups[subName].totalCount++;

    if (!subCatGroups[subName].problemMap[item.message]) {
      subCatGroups[subName].problemMap[item.message] = {
        title: item.message,
        severity: (item.severity || 'medium').toLowerCase(),
        list: [],
      };
    }
    subCatGroups[subName].problemMap[item.message].list.push(item);
  });

  return Object.values(subCatGroups).map((subGroup) => {
    const problems = Object.values(subGroup.problemMap).sort((a, b) => {
      const rankA = SEVERITY_RANK[a.severity] || 2;
      const rankB = SEVERITY_RANK[b.severity] || 2;
      if (rankB !== rankA) return rankB - rankA;
      return b.list.length - a.list.length;
    });
    return {
      name: subGroup.name,
      totalCount: subGroup.totalCount,
      problems,
    };
  });
}

export default function Results() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const { renameProject } = useDatabase();
  const { t, language } = useLanguage();

  const [data, setData] = useState(null);
  const [activeDiff, setActiveDiff] = useState(null);
  const [loadError, setLoadError] = useState(null);

  // Renaming State
  const [isEditingName, setIsEditingName] = useState(false);
  const [customName, setCustomName] = useState('');

  // Selection state for Deep Mode bulk fix
  const [selectedIssues, setSelectedIssues] = useState([]);
  const [isBulkFixing, setIsBulkFixing] = useState(false);

  // Collapsible accordion open state per sub-category (key: `catId-subName`)
  const [openSubCategories, setOpenSubCategories] = useState({});

  useEffect(() => {
    loadResults();
  }, [projectId]);

  const loadResults = async () => {
    setLoadError(null);
    try {
      const res = await window.electronAPI.getAnalysisResults(projectId);
      setData(res);
      setCustomName(res.project.name);
    } catch (err) {
      setLoadError(errorText(t, err.message));
    }
  };

  const handleSaveName = async () => {
    if (!customName.trim()) return;
    setIsEditingName(false);
    await renameProject(projectId, customName.trim());
    setData((prev) => (prev ? { ...prev, project: { ...prev.project, name: customName.trim() } } : prev));
  };

  const handleExport = async () => {
    if (!window.electronAPI) return;
    await window.electronAPI.exportReport(projectId, language);
  };

  const handleExportAiPrompt = async () => {
    if (!window.electronAPI) return;
    await window.electronAPI.exportAiPrompt(projectId);
  };

  const handleExportPdf = async () => {
    if (!window.electronAPI) return;
    await window.electronAPI.exportPdf(projectId, language);
  };

  const requestFix = (issue) => window.electronAPI.generateFix({
    filePath: issue.filePath,
    issue: issue.message,
    code: issue.originalCode,
  });

  const applyFix = (filePath, { original, suggested }) => (
    window.electronAPI.applyFix({ projectId, filePath, original, suggested })
  );

  const handleFixClick = async (issue) => {
    try {
      setActiveDiff({ ...await requestFix(issue), filePath: issue.filePath });
    } catch (err) {
      alert(`Auto-Fix: ${errorText(t, err.message)}`);
    }
  };

  const handleApproveFix = async () => {
    try {
      const { backupPath } = await applyFix(activeDiff.filePath, activeDiff);
      alert(t('results.fixApplied', { path: backupPath }));
      setActiveDiff(null);
    } catch (err) {
      alert(`Auto-Fix: ${errorText(t, err.message)}`);
    }
  };

  const toggleSelectIssue = (issue) => {
    if (selectedIssues.some((s) => s._id === issue._id)) {
      setSelectedIssues(selectedIssues.filter((s) => s._id !== issue._id));
    } else {
      setSelectedIssues([...selectedIssues, issue]);
    }
  };

  const handleBulkFix = async () => {
    const total = selectedIssues.length;
    if (!window.confirm(t('results.confirmBulk', { count: total }))) return;

    setIsBulkFixing(true);
    const failures = [];
    for (const issue of selectedIssues) {
      try {
        await applyFix(issue.filePath, await requestFix(issue));
      } catch (err) {
        failures.push(`${issue.filePath}: ${errorText(t, err.message)}`);
      }
    }
    setIsBulkFixing(false);
    setSelectedIssues([]);
    alert([t('results.bulkDone', { fixed: total - failures.length, total }), ...failures].join('\n'));
  };

  const handleAskChatbot = (issue) => {
    const promptText = t('results.askPrompt', {
      file: issue.filePath,
      category: t(`categories.${issue.category}`),
      message: issue.message,
    });
    window.dispatchEvent(new CustomEvent('ask-chatbot', { detail: promptText }));
    document.getElementById('chatbot-panel-root')?.scrollIntoView({ behavior: 'smooth' });
  };

  const toggleSubCategoryOpen = (key) => {
    setOpenSubCategories((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  if (loadError) {
    return (
      <div style={{ padding: '60px 20px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px' }}>
        <div style={{ fontSize: '3rem' }}>⚠️</div>
        <h2 style={{ fontSize: '1.4rem', fontWeight: 800 }}>{t('results.loadFailed')}</h2>
        <p className="text-muted">{loadError}</p>
        <button className="btn btn-primary" onClick={() => navigate('/')}>
          {t('nav.backToDashboard')}
        </button>
      </div>
    );
  }

  if (!data) {
    return <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>{t('results.loading')}</div>;
  }

  const { project, categoryScores = {}, suggestions = [] } = data;
  const isDeepMode = ['deep', 'changes'].includes(project.mode);

  // Group and sort suggestions into Kanban Columns by Category & Priority
  const categorizedSuggestions = {};
  CATEGORY_LIST.forEach((cat) => {
    categorizedSuggestions[cat.id] = [];
  });

  suggestions.forEach((sug, idx) => {
    const catId = (sug.category || 'codeQuality').toLowerCase();
    const matchedCategory = CATEGORY_LIST.find((c) => c.id.toLowerCase() === catId) || CATEGORY_LIST[2];
    categorizedSuggestions[matchedCategory.id].push({ ...sug, _id: idx });
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      {/* Top Header Navbar */}
      <header className="top-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '24px' }}>
          <span style={{ fontSize: '1.4rem', fontWeight: 800, letterSpacing: '-0.02em' }}>Local AI Architect</span>
          <div style={{ display: 'flex', gap: '16px', fontSize: '0.9rem' }} className="text-muted">
            <span onClick={() => navigate('/')} style={{ cursor: 'pointer' }}>{t('nav.overview')}</span>
            <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{t('nav.report')}</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <button
            className="btn"
            onClick={handleExportPdf}
            style={{
              padding: '6px 14px',
              fontSize: '0.82rem',
              fontWeight: 700,
              backgroundColor: 'rgba(239, 68, 68, 0.15)',
              border: '1px solid rgba(239, 68, 68, 0.4)',
              color: '#F87171',
              cursor: 'pointer',
              transition: 'all 0.2s ease-in-out',
            }}
          >
            {t('results.exportPdf')}
          </button>
          <button
            className="btn"
            onClick={handleExport}
            style={{
              padding: '6px 14px',
              fontSize: '0.82rem',
              fontWeight: 700,
              backgroundColor: 'rgba(59, 130, 246, 0.15)',
              border: '1px solid rgba(59, 130, 246, 0.4)',
              color: '#60A5FA',
              cursor: 'pointer',
              transition: 'all 0.2s ease-in-out',
            }}
          >
            {t('results.exportMd')}
          </button>
          <button
            className="btn"
            onClick={handleExportAiPrompt}
            title={t('results.exportAiHint')}
            style={{
              padding: '6px 14px',
              fontSize: '0.82rem',
              fontWeight: 700,
              backgroundColor: 'rgba(16, 185, 129, 0.15)',
              border: '1px solid rgba(16, 185, 129, 0.4)',
              color: '#34D399',
              cursor: 'pointer',
              transition: 'all 0.2s ease-in-out',
            }}
          >
            {t('results.exportAi')}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="animate-fade-in" style={{ padding: '24px', flex: 1, display: 'flex', flexDirection: 'column', gap: '24px' }}>
        {/* Title Header with Rename Capability */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <button className="btn btn-secondary" onClick={() => navigate('/')} style={{ marginBottom: '8px', padding: '4px 12px', fontSize: '0.8rem' }}>
              {t('nav.backToDashboard')}
            </button>
            
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              {isEditingName ? (
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <input
                    className="input font-mono"
                    style={{ fontSize: '1.4rem', fontWeight: 800, padding: '4px 12px' }}
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSaveName()}
                    autoFocus
                  />
                  <button className="btn btn-primary" onClick={handleSaveName} style={{ padding: '6px 12px', fontSize: '0.85rem' }}>
                    {t('results.save')}
                  </button>
                </div>
              ) : (
                <h1
                  style={{ fontSize: '1.8rem', fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '10px' }}
                  onClick={() => setIsEditingName(true)}
                  title={t('results.renameHint')}
                >
                  {project.name} <span style={{ fontSize: '1.1rem', color: 'var(--primary)' }}>✏️</span>
                </h1>
              )}
            </div>
            <p className="text-muted font-mono" style={{ fontSize: '0.85rem', marginTop: '4px' }}>{project.folderPath}</p>
          </div>

          {isDeepMode && selectedIssues.length > 0 && (
            <button
              className="btn btn-primary"
              onClick={handleBulkFix}
              disabled={isBulkFixing}
              style={{ padding: '10px 20px', boxShadow: '0 0 15px rgba(255,0,0,0.4)' }}
            >
              {t('results.fixCount', { count: selectedIssues.length })}
            </button>
          )}
        </div>

        {project.analyzedFiles < project.totalFiles && (
          <div className="card" role="alert" style={{ borderColor: 'var(--warning)' }}>
            ⚠️ {t('results.incomplete', { analyzed: project.analyzedFiles, total: project.totalFiles })}
          </div>
        )}

        {/* Score & Charts Row */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr 2fr', gap: '20px' }}>
          {/* Score */}
          <div className="card" style={{ backgroundColor: 'var(--surface-low)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
            <span className="text-muted font-mono" style={{ fontSize: '0.8rem', textTransform: 'uppercase' }}>{t('results.overallScore')}</span>
            <div style={{ fontSize: '3.5rem', fontWeight: 900, color: 'var(--primary)', lineHeight: 1.2 }}>
              {project.overallScore ? project.overallScore.toFixed(1) : 'N/A'}
            </div>
            <span className="text-muted font-mono" style={{ fontSize: '0.8rem' }}>{t('results.points')}</span>
          </div>

          {/* Radar */}
          <div className="card" style={{ backgroundColor: 'var(--surface-low)' }}>
            <h4 style={{ fontSize: '0.95rem', fontWeight: 800, marginBottom: '8px' }}>{t('results.radarTitle')}</h4>
            <RadarChart scores={categoryScores} />
          </div>

          {/* Bar */}
          <div className="card" style={{ backgroundColor: 'var(--surface-low)' }}>
            <h4 style={{ fontSize: '0.95rem', fontWeight: 800, marginBottom: '8px' }}>{t('results.barTitle')}</h4>
            <BarChart scores={categoryScores} />
          </div>
        </div>

        {/* Categorized Kanban Columns Section */}
        <div className="card" style={{ backgroundColor: 'var(--surface-low)', display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h3 style={{ fontSize: '1.2rem', fontWeight: 800 }}>{t('results.byCategory')}</h3>
              <p className="text-muted" style={{ fontSize: '0.85rem' }}>{t('results.byCategoryHint')}</p>
            </div>
            <span className={`badge ${isDeepMode ? 'badge-red' : 'badge-gray'}`} style={project.mode === 'quick' ? { backgroundColor: 'rgba(0,230,118,0.2)', color: '#00E676' } : {}}>
              {t(`modes.${project.mode}`)}
            </span>
          </div>

          {/* 5 Vertical Category Columns Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '16px', overflowX: 'auto', minHeight: '400px' }}>
            {CATEGORY_LIST.map((cat) => {
              const rawItems = categorizedSuggestions[cat.id] || [];
              const subGroups = groupSubCategories(rawItems, cat.id);
              const scoreVal = categoryScores[cat.id];

              return (
                <div
                  key={cat.id}
                  style={{
                    backgroundColor: 'var(--surface-lowest)',
                    border: '1px solid var(--glass-border)',
                    borderRadius: 'var(--radius-md)',
                    padding: '14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                    minWidth: '230px',
                  }}
                >
                  {/* Column Header */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--glass-border)', paddingBottom: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 800, fontSize: '0.9rem' }}>
                      <span>{cat.icon}</span>
                      <span>{t(`categories.${cat.id}`)}</span>
                    </div>
                    <span className="badge badge-gray font-mono">{rawItems.length}</span>
                  </div>

                  {/* Empty Column Note handling score discrepancy */}
                  {rawItems.length === 0 ? (
                    <div
                      style={{
                        padding: '16px 12px',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: 'var(--surface-highest)',
                        border: '1px solid var(--glass-border)',
                        textAlign: 'center',
                        fontSize: '0.8rem',
                        lineHeight: 1.5,
                      }}
                    >
                      <div style={{ fontWeight: 700, marginBottom: '4px', color: 'var(--success)' }}>{scoreVal === undefined ? '—' : t('results.noIssues')}</div>
                      <div className="text-muted font-mono" style={{ fontSize: '0.75rem' }}>
                        {t('results.categoryScore')}: <span style={{ color: 'var(--primary)', fontWeight: 700 }}>{scoreVal === undefined ? '—' : `${scoreVal.toFixed(1)}/10`}</span>
                      </div>
                    </div>
                  ) : (
                    /* Render 2-Level Nested Collapsible Accordions (Main Sub-Category -> Problem Group -> Files) */
                    subGroups.map((sub, sIdx) => {
                      const mainGroupKey = `${cat.id}-${sub.name}`;
                      const isMainExpanded = openSubCategories[mainGroupKey] !== false; // default open (expanded)

                      return (
                        <div
                          key={sIdx}
                          style={{
                            border: '1px solid var(--glass-border)',
                            borderRadius: 'var(--radius-md)',
                            backgroundColor: 'var(--surface-high)',
                            overflow: 'hidden',
                          }}
                        >
                          {/* Level 2: Main Sub-Category Accordion Header */}
                          <div
                            onClick={() => toggleSubCategoryOpen(mainGroupKey)}
                            style={{
                              padding: '10px 12px',
                              backgroundColor: 'var(--surface-highest)',
                              cursor: 'pointer',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              userSelect: 'none',
                              borderBottom: isMainExpanded ? '1px solid var(--glass-border)' : 'none',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.85rem', fontWeight: 800 }}>
                              <span>{isMainExpanded ? '▼' : '▶'}</span>
                              <span>📂 {t(`results.groups.${sub.name}`)}</span>
                            </div>
                            <span className="badge badge-red font-mono" style={{ fontSize: '0.68rem' }}>
                              {t('results.issueCount', { count: sub.totalCount })}
                            </span>
                          </div>

                          {/* Level 2 Body: List of Problem Groups */}
                          {isMainExpanded && (
                            <div style={{ padding: '10px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                              {sub.problems.map((prob, pIdx) => {
                                const probGroupKey = `${cat.id}-${sub.name}-${prob.title}`;
                                const isProbExpanded = openSubCategories[probGroupKey] === true; // default collapsed for compact view
                                const sevColor = prob.severity === 'critical' ? 'badge-red' : prob.severity === 'high' ? 'badge-red' : 'badge-gray';

                                return (
                                  <div
                                    key={pIdx}
                                    style={{
                                      border: '1px solid var(--glass-border)',
                                      borderRadius: 'var(--radius-sm)',
                                      backgroundColor: 'var(--surface-lowest)',
                                      overflow: 'hidden',
                                    }}
                                  >
                                    {/* Level 3: Problem Group Accordion Header */}
                                    <div
                                      onClick={() => toggleSubCategoryOpen(probGroupKey)}
                                      style={{
                                        padding: '8px 10px',
                                        backgroundColor: 'rgba(255, 255, 255, 0.03)',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '6px',
                                        userSelect: 'none',
                                      }}
                                    >
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', fontWeight: 700 }}>
                                          <span>{isProbExpanded ? '▼' : '▶'}</span>
                                          <span className={`badge ${sevColor} font-mono`} style={{ fontSize: '0.58rem', padding: '1px 4px' }}>
                                            {t(`results.${prob.severity}`)}
                                          </span>
                                        </div>
                                        <span className="badge badge-gray font-mono" style={{ fontSize: '0.65rem', backgroundColor: 'rgba(255,255,255,0.08)' }}>
                                          {t('results.placeCount', { count: prob.list.length })}
                                        </span>
                                      </div>
                                      <div style={{ fontSize: '0.78rem', color: 'var(--text-primary)', lineHeight: 1.3, fontWeight: 600, paddingLeft: '14px' }}>
                                        {prob.title}
                                      </div>
                                    </div>

                                    {/* Level 4: List of Files where this problem occurs */}
                                    {isProbExpanded && (
                                      <div style={{ padding: '8px', display: 'flex', flexDirection: 'column', gap: '8px', borderTop: '1px solid var(--glass-border)', backgroundColor: 'var(--surface-high)' }}>
                                        {prob.list.map((item) => {
                                          const isSelected = selectedIssues.some((s) => s._id === item._id);

                                          return (
                                            <div
                                              key={item._id}
                                              style={{
                                                padding: '8px',
                                                borderRadius: 'var(--radius-sm)',
                                                backgroundColor: isSelected ? 'rgba(255, 0, 0, 0.15)' : 'var(--surface-lowest)',
                                                border: isSelected ? '1px solid var(--primary)' : '1px solid var(--glass-border)',
                                                display: 'flex',
                                                flexDirection: 'column',
                                                gap: '6px',
                                                fontSize: '0.8rem',
                                              }}
                                            >
                                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                  {isDeepMode && item.originalCode && (
                                                    <input
                                                      type="checkbox"
                                                      checked={isSelected}
                                                      onChange={() => toggleSelectIssue(item)}
                                                      style={{ cursor: 'pointer', accentColor: 'var(--primary)' }}
                                                    />
                                                  )}
                                                  <span className="font-mono text-muted" style={{ fontSize: '0.73rem', wordBreak: 'break-all', fontWeight: 600 }}>
                                                    📄 {item.filePath}
                                                  </span>
                                                </div>
                                                {item.lineNumber && (
                                                  <span className="font-mono text-muted" style={{ fontSize: '0.68rem' }}>
                                                    {t('results.line')}: {item.lineNumber}
                                                  </span>
                                                )}
                                              </div>

                                              {item.originalCode && (
                                                <div className="font-mono" style={{ fontSize: '0.68rem', backgroundColor: 'rgba(0,0,0,0.3)', padding: '4px 6px', borderRadius: '4px', color: 'var(--text-muted)', overflowX: 'auto' }}>
                                                  {item.originalCode}
                                                </div>
                                              )}

                                              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '2px' }}>
                                                {isDeepMode && item.originalCode ? (
                                                  <button
                                                    className="btn btn-secondary"
                                                    onClick={() => handleFixClick(item)}
                                                    style={{ padding: '2px 6px', fontSize: '0.7rem' }}
                                                  >
                                                    🛠️ {t('results.fix')}
                                                  </button>
                                                ) : (
                                                  <button
                                                    className="btn btn-secondary"
                                                    onClick={() => handleAskChatbot(item)}
                                                    style={{ padding: '2px 6px', fontSize: '0.7rem' }}
                                                  >
                                                    💬 {t('results.askBot')}
                                                  </button>
                                                )}
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Embedded Chatbot Panel */}
        <ChatbotPanel />

        {/* Diff Viewer Dialog */}
        {activeDiff && (
          <DiffViewer
            isOpen={!!activeDiff}
            onClose={() => setActiveDiff(null)}
            originalCode={activeDiff.original}
            suggestedCode={activeDiff.suggested}
            fileName={activeDiff.filePath}
            onApprove={handleApproveFix}
          />
        )}
      </div>

      {/* Footer Metric Bar */}
      <footer className="footer-bar font-mono">
        <div style={{ display: 'flex', gap: '20px', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--primary)' }} />
            <span>{t('results.ready')}</span>
          </div>
        </div>
        <div>v{__APP_VERSION__}</div>
      </footer>
    </div>
  );
}
