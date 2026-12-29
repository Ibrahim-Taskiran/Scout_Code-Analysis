'use strict';

const path = require('path');
const { app, ipcMain, dialog } = require('electron');
const database = require('./database');
const ollamaService = require('./ollama-service');
const ollamaInstaller = require('./ollama-installer');
const analysisEngine = require('./analysis-engine');
const autoFixService = require('./auto-fix-service');
const exportService = require('./export-service');
const { getLibraryStats } = require('./library-stats');
const { buildChatPrompt } = require('./prompts/chatbot-prompt');
const updater = require('./updater');

/**
 * In-memory chat conversation context for Ollama multi-turn chat.
 * Reset on clearHistory or app restart.
 */
let chatContext = null;

function requireProject(projectId) {
  const project = database.getProjectById(projectId);
  if (!project) throw new Error('reportNotFound');
  return project;
}

async function requireModel(wanted) {
  const model = await ollamaService.pickModel(wanted);
  if (!model) throw new Error('noModel');
  return model;
}

/**
 * Register all IPC handlers.
 * @param {Electron.BrowserWindow} mainWindow - The main browser window
 */
function registerIpcHandlers(mainWindow) {
  const send = (channel, data) => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send(channel, data);
  };

  // ──────────────────────────────────
  // Dialog
  // ──────────────────────────────────

  ipcMain.handle('dialog:selectFolder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: 'Select Project Folder',
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true, filePath: null };
    }

    return { canceled: false, filePath: result.filePaths[0] };
  });

  // ──────────────────────────────────
  // Analysis
  // ──────────────────────────────────

  ipcMain.handle('analysis:start', async (_event, config) => {
    // Fire and forget: progress, completion and errors are sent as events
    analysisEngine.startAnalysis(config, send).catch((err) => {
      console.error('[IPC] analysis:start error:', err.message);
      send('analysis:error', { error: err.message });
    });
  });

  ipcMain.handle('analysis:cancel', async () => {
    analysisEngine.cancelAnalysis();
  });

  ipcMain.handle('analysis:getStatus', async () => {
    return analysisEngine.getAnalysisStatus();
  });

  ipcMain.handle('analysis:getResults', async (_event, { projectId }) => {
    const project = requireProject(projectId);
    const scores = database.getAnalysisResults(projectId);
    return {
      project,
      suggestions: database.getSuggestions(projectId),
      categoryScores: Object.fromEntries(scores.map(({ category, score }) => [category, score])),
    };
  });

  // ──────────────────────────────────
  // Projects
  // ──────────────────────────────────

  ipcMain.handle('projects:getAll', async () => {
    return database.getAllProjects();
  });

  ipcMain.handle('projects:delete', async (_event, { projectId }) => {
    database.deleteProject(projectId);
    return { success: true };
  });

  ipcMain.handle('projects:rename', async (_event, { projectId, name }) => {
    database.renameProject(projectId, name);
    return { success: true };
  });

  // ──────────────────────────────────
  // Settings
  // ──────────────────────────────────

  ipcMain.handle('settings:get', async () => {
    return database.getSettings();
  });

  ipcMain.handle('settings:save', async (_event, { settings }) => {
    const before = database.getSettings();
    const saved = database.saveSettings(settings);
    const changed = [saved.fastModeModel, saved.deepModeModel]
      .filter((model) => ![before.fastModeModel, before.deepModeModel].includes(model));
    if (changed.length > 0) {
      chatContext = null; // its tokens belong to the old model
      downloadMissingModels(changed);
    }
    return saved;
  });

  /** Download the chosen models in the background. The settings page shows the progress. */
  async function downloadMissingModels(wantedModels) {
    try {
      if (!(await ollamaInstaller.ensureOllamaRunning())) return;
      const installed = await ollamaService.listModels();
      for (const model of new Set(wantedModels)) {
        if (installed.some(({ name }) => ollamaService.isSameModel(name, model))) continue;
        await ollamaService.pullModel(model, ({ percent }) => {
          send('ollama:install-progress', { step: 'pulling', percent, model });
        });
        send('ollama:install-progress', { step: 'complete', percent: 100, model });
      }
    } catch (err) {
      console.warn('[Settings] Failed to download a model:', err.message);
      send('ollama:install-progress', { step: 'error', error: err.message });
    }
  }

  // ──────────────────────────────────
  // Chat
  // ──────────────────────────────────

  ipcMain.handle('chat:send', async (_event, { message, language }) => {
    try {
      const model = await requireModel(database.getSettings().fastModeModel);
      const context = {};

      const [latestProject] = database.getAllProjects();
      if (latestProject) {
        const scores = database.getAnalysisResults(latestProject.id);
        context.analysisResults = {
          projectName: latestProject.name,
          overallScore: latestProject.overallScore,
          categoryScores: Object.fromEntries(scores.map(({ category, score }) => [category, score])),
          topIssues: database.getSuggestions(latestProject.id).slice(0, 10),
        };
        context.languageStats = getLibraryStats().languages;
      }

      chatContext = await ollamaService.streamChat(
        buildChatPrompt(message, context, language),
        model,
        chatContext,
        (chunk) => send('chat:response-chunk', chunk)
      );
    } catch (err) {
      console.error('[IPC] chat:send error:', err.message);
      send('chat:response-chunk', { chunk: `⚠️ ${err.message}`, done: true });
    }
  });

  ipcMain.handle('chat:stop', async () => {
    ollamaService.stopChat();
    return { success: true };
  });

  ipcMain.handle('chat:clearHistory', async () => {
    chatContext = null;
    return { success: true };
  });

  // ──────────────────────────────────
  // Export
  // ──────────────────────────────────

  ipcMain.handle('export:report', async (_event, { projectId, language }) => {
    const project = requireProject(projectId);
    const markdown = exportService.exportToMarkdown(
      project, database.getAnalysisResults(projectId), database.getSuggestions(projectId), language
    );
    return exportService.saveReport(markdown, project.name, false);
  });

  ipcMain.handle('export:aiPrompt', async (_event, { projectId }) => {
    const project = requireProject(projectId);
    const markdown = exportService.exportToAiPrompt(
      project, database.getAnalysisResults(projectId), database.getSuggestions(projectId)
    );
    return exportService.saveReport(markdown, project.name, true);
  });

  ipcMain.handle('export:pdf', async (_event, { projectId, language }) => {
    return exportService.savePdfReport(
      requireProject(projectId), database.getAnalysisResults(projectId), database.getSuggestions(projectId), language
    );
  });

  // ──────────────────────────────────
  // Ollama
  // ──────────────────────────────────

  ipcMain.handle('ollama:check', async () => {
    const running = await ollamaInstaller.ensureOllamaRunning();
    return running ? ollamaService.checkConnection() : { running, models: [] };
  });

  ipcMain.handle('ollama:install', async () => {
    const onProgress = (progress) => send('ollama:install-progress', progress);
    await ollamaInstaller.installOllama(onProgress);

    // Only the fast model: the deep one is several GB more and is downloaded on its first use
    const { fastModeModel: model } = database.getSettings();
    if (!ollamaService.isSameModel(await ollamaService.pickModel(model) ?? '', model)) {
      await ollamaService.pullModel(model, ({ percent }) => onProgress({ step: 'pulling', percent, model }));
    }
  });

  // ──────────────────────────────────
  // Auto-Fix
  // ──────────────────────────────────

  ipcMain.handle('autofix:generate', async (_event, { filePath, issue, code }) => {
    const model = await requireModel(database.getSettings().deepModeModel);
    return autoFixService.generateFix(filePath, issue, code, model);
  });

  ipcMain.handle('autofix:apply', async (_event, { projectId, filePath, original, suggested }) => {
    const { folderPath } = requireProject(projectId);
    const backupRoot = path.join(app.getPath('userData'), 'backups');
    return autoFixService.applyFix(folderPath, filePath, original, suggested, backupRoot);
  });

  // ──────────────────────────────────
  // Library Stats
  // ──────────────────────────────────

  ipcMain.handle('library:getStats', async () => {
    return getLibraryStats();
  });

  // ──────────────────────────────────
  // Updates
  // ──────────────────────────────────

  ipcMain.handle('update:check', async () => {
    const result = await updater.checkForUpdates();
    return result;
  });

  ipcMain.handle('update:install', async () => {
    updater.installUpdate();
  });
}

module.exports = {
  registerIpcHandlers,
};
