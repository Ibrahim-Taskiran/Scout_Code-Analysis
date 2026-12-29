'use strict';

const { dialog, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { t } = require('./i18n');

/**
 * Category emoji mapping for reports.
 */
const CATEGORY_EMOJIS = {
  security: '🔒',
  performance: '⚡',
  codeQuality: '🧹',
  testCoverage: '🧪',
  architecture: '🏗️',
};

/**
 * Severity emoji mapping.
 */
const SEVERITY_EMOJIS = {
  critical: '🔴',
  high: '🟠',
  medium: '🟡',
  low: '🟢',
};

const formatScore = (score) => (typeof score === 'number' ? score.toFixed(1) : '?');
const today = () => new Date().toISOString().split('T')[0];
const safeFileName = (name) => name.replace(/[^a-zA-Z0-9_-]/g, '_');

/** File and line of a finding, as shown in the reports. */
function location(suggestion, text) {
  return suggestion.lineNumber
    ? `${suggestion.filePath} (${text('results.line')} ${suggestion.lineNumber})`
    : suggestion.filePath;
}

/** Text that warns when a report does not cover the whole project, else null. */
function coverageNote(project, text) {
  return project.analyzedFiles < project.totalFiles
    ? text('results.incomplete', { analyzed: project.analyzedFiles, total: project.totalFiles })
    : null;
}

/**
 * Generate a clean, human-readable Markdown report from analysis data.
 */
function exportToMarkdown(project, scores, suggestions, language) {
  const text = (key, params) => t(language, key, params);
  const note = coverageNote(project, text);
  const lines = [
    `# 🔍 ${text('report.title')}`,
    '',
    `- **${text('report.project')}:** ${project.name}`,
    `- **${text('report.path')}:** \`${project.folderPath}\``,
    `- **${text('report.date')}:** ${project.analysisDate}`,
    `- **${text('report.mode')}:** ${text(`modes.${project.mode}`)}`,
    ...(note ? ['', `> ⚠️ ${note}`] : []),
    '',
    `## 📊 ${text('results.overallScore')}: ${formatScore(project.overallScore)} / 10`,
    '',
    ...scores.map(({ category, score }) => (
      `- ${CATEGORY_EMOJIS[category]} **${text(`categories.${category}`)}**: \`${formatScore(score)}/10\` ${generateScoreBar(score)}`
    )),
    '',
    `## 💡 ${text('results.issues')}`,
    '',
  ];

  if (suggestions.length === 0) lines.push(text('results.noIssues'), '');
  suggestions.forEach((s, i) => {
    lines.push(
      `### ${i + 1}. ${SEVERITY_EMOJIS[s.severity] || '🟡'} \`${location(s, text)}\` — ${text(`categories.${s.category}`)}`,
      '',
      s.message,
      ''
    );
    if (s.originalCode) lines.push(`**${text('results.currentCode')}:**`, '```', s.originalCode, '```', '');
    if (s.suggestedCode) lines.push(`**${text('results.suggestedCode')}:**`, '```', s.suggestedCode, '```', '');
  });

  lines.push(`*Scout Code Analysis, ${today()}*`, '');
  return lines.join('\n');
}

/**
 * Generate a specialized AI Prompt Markdown document for passing to an AI assistant.
 */
function exportToAiPrompt(projectData, analysisResults, suggestions) {
  const lines = [];

  lines.push(`# 🤖 AI SYSTEM PROMPT: CODE REFACTORING & AUDIT FIXES`);
  lines.push('');
  lines.push('> **Instruction to AI Assistant**: You are acting as an expert Senior Software Architect and Code Auditor. Examine the codebase audit finding below for project **' + projectData.name + '** and follow the structured tasks to refactor, fix, and optimize every reported issue.');
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 📌 PROJECT METADATA');
  lines.push(`- **Project Name**: \`${projectData.name}\``);
  lines.push(`- **Project Root Path**: \`${projectData.folderPath}\``);
  lines.push(`- **Analysis Date**: \`${projectData.analysisDate}\``);
  const modeLabel = projectData.mode === 'deep' ? 'Deep Analysis' : projectData.mode === 'quick' ? 'Quick Scan (Regex)' : 'Fast Analysis';
  lines.push(`- **Scan Mode**: \`${modeLabel}\``);
  const overallScore = typeof projectData.overallScore === 'number' ? projectData.overallScore.toFixed(1) : '?';
  lines.push(`- **Overall Health Score**: \`${overallScore}/10\``);
  lines.push('');

  lines.push('### Category Audit Scores:');
  if (analysisResults && analysisResults.length > 0) {
    for (const res of analysisResults) {
      const catName = res.category.toUpperCase();
      const score = typeof res.score === 'number' ? res.score.toFixed(1) : '?';
      lines.push(`- **${catName}**: \`${score}/10\``);
    }
  }
  lines.push('');
  lines.push('---');
  lines.push('');

  lines.push('## 🎯 OBJECTIVES & GUIDELINES FOR THE AI ASSISTANT');
  lines.push('1. Address all detected issues listed below step by step.');
  lines.push('2. Explain the root cause and refactor the code to eliminate security leaks, performance bottlenecks, or architectural smells.');
  lines.push('3. Preserve clean code standards, avoid regressions, and maintain existing project style.');
  lines.push('');
  lines.push('---');
  lines.push('');

  lines.push('## 🛠️ DETECTED TASKS & ACTIONABLE FIXES');
  lines.push('');

  if (suggestions && suggestions.length > 0) {
    const byCategory = {};
    for (const sug of suggestions) {
      const cat = (sug.category || 'general').toUpperCase();
      if (!byCategory[cat]) byCategory[cat] = [];
      byCategory[cat].push(sug);
    }

    let itemNum = 1;
    for (const [category, items] of Object.entries(byCategory)) {
      lines.push(`### 📂 CATEGORY: ${category}`);
      lines.push('');

      for (const item of items) {
        const file = item.filePath || item.file || 'General';
        const lineStr = (item.lineNumber || item.line) ? ` (Line ${item.lineNumber || item.line})` : '';
        const severity = (item.severity || 'medium').toUpperCase();

        lines.push(`#### Task ${itemNum++}: \`${file}\`${lineStr} [${severity}]`);
        lines.push(`- **Issue Summary**: ${item.message || 'No description'}`);

        if (item.originalCode) {
          lines.push('- **Current Problematic Code**:');
          lines.push('  ```');
          lines.push(`  ${item.originalCode}`);
          lines.push('  ```');
        }

        if (item.suggestedCode) {
          lines.push('- **Recommended Fix Snippet**:');
          lines.push('  ```');
          lines.push(`  ${item.suggestedCode}`);
          lines.push('  ```');
        }

        lines.push('');
      }
    }
  } else {
    lines.push('No issues found. Confirm project stability.');
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('## 🚀 CONFIRMATION REQUEST');
  lines.push('After applying these fixes, summarize all modifications made and verify project test coverage.');
  lines.push('');

  return lines.join('\n');
}

/**
 * Generate a visual score bar.
 */
function generateScoreBar(score) {
  if (typeof score !== 'number') return '';
  const filled = Math.round(score);
  const empty = 10 - filled;
  return '█'.repeat(filled) + '░'.repeat(empty);
}

/**
 * Open a save dialog and write markdown report.
 */
async function saveReport(markdown, projectName, isAiPrompt = false) {
  const suffix = isAiPrompt ? 'AI_Prompt' : 'Summary_Report';
  const defaultFileName = `${safeFileName(projectName)}_${suffix}_${today()}.md`;
  const dialogTitle = isAiPrompt ? 'Save AI Prompt Report (.md)' : 'Save Summary Analysis Report (.md)';

  const result = await dialog.showSaveDialog({
    title: dialogTitle,
    defaultPath: defaultFileName,
    filters: [
      { name: 'Markdown Files', extensions: ['md'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });

  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }

  try {
    fs.writeFileSync(result.filePath, markdown, 'utf-8');
    return { canceled: false, filePath: result.filePath };
  } catch (err) {
    throw new Error(`Failed to save report: ${err.message}`);
  }
}

/** Escape text for HTML: code from the analyzed project must never become markup in the report. */
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * Build the HTML page that is printed to PDF.
 */
function buildReportHtml(project, scores, suggestions, language) {
  const text = (key, params) => escapeHtml(t(language, key, params));
  const note = coverageNote(project, text);
  const scoreColor = (score) => (score >= 7 ? '#10b981' : score >= 4 ? '#f59e0b' : '#ef4444');
  const severityColor = { critical: '#ef4444', high: '#f97316', medium: '#f59e0b', low: '#10b981' };

  const scoresHtml = scores.map(({ category, score }) => `
    <div class="row"><span>${text(`categories.${category}`)}</span><span>${formatScore(score)} / 10</span></div>
    <div class="track"><div style="width: ${score * 10}%; background: ${scoreColor(score)};"></div></div>
  `).join('');

  const suggestionsHtml = suggestions.map((s) => `
    <div class="issue">
      <div class="row">
        <code>📄 ${escapeHtml(location(s, text))}</code>
        <span class="severity" style="background: ${severityColor[s.severity] || '#f59e0b'}">${escapeHtml(s.severity)}</span>
      </div>
      <p>${escapeHtml(s.message)}</p>
      ${s.originalCode ? `<pre><b>${text('results.currentCode')}:</b>\n${escapeHtml(s.originalCode)}</pre>` : ''}
      ${s.suggestedCode ? `<pre class="fix"><b>${text('results.suggestedCode')}:</b>\n${escapeHtml(s.suggestedCode)}</pre>` : ''}
    </div>
  `).join('') || `<p>${text('results.noIssues')}</p>`;

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: system-ui, sans-serif; font-size: 13px; color: #1f2937; margin: 0; padding: 24px; background: #fafafa; }
    .header { background: #1e1e2d; color: #fff; padding: 24px; border-radius: 12px; }
    h1 { margin: 0 0 12px; font-size: 24px; }
    h2 { font-size: 16px; margin: 24px 0 12px; border-bottom: 2px solid #e5e7eb; padding-bottom: 6px; }
    .row { display: flex; justify-content: space-between; align-items: center; font-weight: 600; margin-bottom: 4px; }
    .overall { font-size: 32px; font-weight: 900; color: #ef4444; }
    .track { height: 8px; background: #e5e7eb; border-radius: 4px; overflow: hidden; margin-bottom: 12px; }
    .track div { height: 100%; }
    .issue { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 14px; margin-bottom: 14px; page-break-inside: avoid; }
    .severity { color: #fff; font-size: 10px; padding: 2px 6px; border-radius: 4px; text-transform: uppercase; }
    pre { font-size: 11px; background: #f3f4f6; padding: 8px; border-radius: 4px; white-space: pre-wrap; overflow-wrap: anywhere; }
    pre.fix { background: #ecfdf5; color: #065f46; }
  </style>
</head>
<body>
  <div class="header">
    <h1>🔍 ${text('report.title')}</h1>
    <div>${text('report.project')}: ${escapeHtml(project.name)}</div>
    <div>${text('report.path')}: ${escapeHtml(project.folderPath)}</div>
    <div>${text('report.date')}: ${escapeHtml(project.analysisDate)}</div>
    <div>${text('report.mode')}: ${text(`modes.${project.mode}`)}</div>
  </div>
  ${note ? `<p>⚠️ ${note}</p>` : ''}
  <h2 class="row"><span>${text('results.overallScore')}</span><span class="overall">${formatScore(project.overallScore)} / 10</span></h2>
  ${scoresHtml}
  <h2>${text('results.issues')}</h2>
  ${suggestionsHtml}
</body>
</html>`;
}

/**
 * Generate PDF report and open save dialog.
 */
async function savePdfReport(project, scores, suggestions, language) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-report-'));
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, javascript: false },
  });

  try {
    // A file, because a data: URL is limited to 2 MB
    const htmlPath = path.join(dir, 'report.html');
    fs.writeFileSync(htmlPath, buildReportHtml(project, scores, suggestions, language), 'utf-8');
    await win.loadFile(htmlPath);
    const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' });

    const result = await dialog.showSaveDialog({
      defaultPath: `${safeFileName(project.name)}_Report_${today()}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };

    fs.writeFileSync(result.filePath, pdf);
    return { canceled: false, filePath: result.filePath };
  } finally {
    win.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = {
  buildReportHtml,
  exportToMarkdown,
  exportToAiPrompt,
  saveReport,
  savePdfReport,
};
