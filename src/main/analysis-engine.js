'use strict';

const { createHash } = require('crypto');
const fs = require('fs');
const path = require('path');
const { scanDirectory } = require('./file-scanner');
const { average, chunkFile, mergeResults } = require('./chunking-service');
const { CATEGORIES, buildAnalysisPrompt, buildAnalysisSchema } = require('./prompts/analysis-prompt');
const ollamaService = require('./ollama-service');
const database = require('./database');
const { notifyAnalysisComplete } = require('./notification-service');
const { runQuickScan, sortByRisk } = require('./quick-scanner');

const MODES = ['quick', 'fast', 'deep'];
const MAX_FILE_BYTES = 1048576;

/** Documents and data that a code review says nothing useful about. Quick scan still checks them. */
const NOT_FOR_MODEL = ['Markdown', 'JSON', 'Environment'];

/** The running analysis: { controller, mode, progress }, or null. */
let current = null;

/**
 * Analyze a project folder and save the report.
 * @param {Object} config - Analysis configuration
 * @param {string} config.folderPath - Absolute path to the folder to analyze
 * @param {string} config.mode - 'fast', 'deep', or 'quick'
 * @param {string[]} config.categories - Array of selected category keys
 * @param {string} config.language - 'tr' or 'en', the language of the findings
 * @param {Function} send - Sends an event to the renderer: (channel, data)
 * @returns {Promise<number|null>} The created project ID, or null when cancelled
 */
async function startAnalysis(config, send) {
  if (current) throw new Error('alreadyRunning');
  if (!MODES.includes(config.mode)) throw new Error(`Unknown mode: ${config.mode}`);

  const run = { controller: new AbortController(), mode: config.mode, progress: { percent: 0 } };
  current = run;
  const { signal } = run.controller;
  const onProgress = (progress) => {
    if (signal.aborted) return;
    run.progress = progress;
    send('analysis:progress', progress);
  };

  let projectId;
  let overallScore;
  try {
    ({ projectId, overallScore } = await analyze(config, signal, onProgress));
  } catch (err) {
    if (signal.aborted) return null;
    throw err;
  } finally {
    // A cancelled run is already replaced by null or by a newer run
    if (current === run) current = null;
  }

  send('analysis:complete', { projectId });
  notifyAnalysisComplete(path.basename(config.folderPath), overallScore);
  return projectId;
}

async function analyze(config, signal, onProgress) {
  const { folderPath, mode } = config;
  const language = config.language === 'en' ? 'en' : 'tr';
  const categories = config.categories.filter((category) => Object.hasOwn(CATEGORIES, category));
  if (categories.length === 0) throw new Error('noCategories');

  const settings = database.getSettings();
  const model = mode === 'quick'
    ? null
    : await prepareModel(mode === 'deep' ? settings.deepModeModel : settings.fastModeModel, signal, onProgress);

  onProgress({ phase: 'scanning', percent: 0 });
  let { files } = await scanDirectory(folderPath, settings.excludedFolders, settings.excludedFileTypes);
  if (mode !== 'quick') {
    files = await sortByRisk(files.filter((file) => !NOT_FOR_MODEL.includes(file.language)));
  }
  if (files.length === 0) throw new Error('noFiles');

  const onFile = (index, currentFile) => onProgress({
    percent: Math.round((index / files.length) * 100),
    currentFile,
    fileIndex: index + 1,
    totalFiles: files.length,
    model,
  });

  const { scores, issues, analyzedFiles = files.length } = mode === 'quick'
    ? await runQuickScan(folderPath, files, categories, { language, onProgress: onFile, signal })
    : await reviewWithModel(files, { categories, mode, language, model }, signal, onFile);

  const overallScore = average(Object.values(scores));
  const projectId = database.saveReport({
    name: path.basename(folderPath),
    folderPath,
    mode,
    selectedCategories: categories,
    overallScore,
    analyzedFiles,
    totalFiles: files.length,
  }, scores, issues);
  return { projectId, overallScore };
}

/** Download the wanted model if it is missing. Without a connection, use an installed one instead. */
async function prepareModel(wanted, signal, onProgress) {
  let installed;
  try {
    installed = await ollamaService.pickModel(wanted);
  } catch {
    throw new Error('ollamaUnreachable');
  }
  if (installed && ollamaService.isSameModel(installed, wanted)) return installed;

  try {
    onProgress({ phase: 'downloading', percent: 0, model: wanted });
    await ollamaService.pullModel(wanted, ({ percent }) => {
      onProgress({ phase: 'downloading', percent, model: wanted });
    }, signal);
    return wanted;
  } catch (err) {
    signal.throwIfAborted();
    if (!installed) throw err;
    console.warn(`[AnalysisEngine] Cannot download ${wanted}, using ${installed}: ${err.message}`);
    return installed;
  }
}

/**
 * Review each file with the model. Files that fail are left out of the scores,
 * and `analyzedFiles` tells how many were really reviewed. When the user stops
 * the analysis, the files reviewed so far make the report.
 */
async function reviewWithModel(files, { categories, mode, language, model }, signal, onFile) {
  const schema = buildAnalysisSchema(categories, mode);
  const reviews = [];
  let analyzedFiles = 0;
  let lastError = new Error('noFiles');

  for (const [index, file] of files.entries()) {
    if (signal.aborted) break;
    onFile(index, file.relativePath);

    try {
      const stat = await fs.promises.stat(file.path);
      if (stat.size > MAX_FILE_BYTES) throw new Error('file is larger than 1 MB');

      const content = await fs.promises.readFile(file.path, 'utf-8');
      if (content.trim()) {
        const results = [];
        for (const chunk of chunkFile(content, file.language)) {
          const prompt = buildAnalysisPrompt(chunk, file.relativePath, file.language, categories, mode, language);
          results.push(await reviewChunk(prompt, model, schema, signal));
        }
        const { scores, issues } = mergeResults(results);
        reviews.push({
          scores,
          issues: issues.map((issue) => ({
            ...issue,
            file: file.relativePath,
            line: findLine(content, issue.originalCode),
          })),
        });
      }
      analyzedFiles++;
    } catch (err) {
      if (signal.aborted) break;
      lastError = err;
      console.warn(`[AnalysisEngine] Skipped ${file.relativePath}: ${err.message}`);
    }
  }

  if (reviews.length === 0) {
    signal.throwIfAborted();
    throw lastError;
  }
  return { ...mergeResults(reviews), analyzedFiles };
}

/** Ask the model, or take the saved answer when the same code was reviewed with the same settings before. */
async function reviewChunk(prompt, model, schema, signal) {
  const key = createHash('sha256').update(`${model}\n${prompt}`).digest('hex');
  const cached = database.getCachedReview(key);
  if (cached) return cached;

  const answer = await ollamaService.generateJson(prompt, model, schema, signal);
  database.saveCachedReview(key, answer);
  return answer;
}

/** Line of a quoted snippet. Models count lines badly, so the number is never taken from the answer. */
function findLine(content, snippet) {
  const firstLine = snippet.trim().split('\n')[0].trim();
  const index = firstLine ? content.indexOf(firstLine) : -1;
  return index === -1 ? null : content.slice(0, index).split('\n').length;
}

/** Stop the current analysis at once. A model review keeps the files that are done. */
function cancelAnalysis() {
  current?.controller.abort();
  current = null;
}

/** Get current analysis status and progress for reconnecting UI. */
function getAnalysisStatus() {
  return { isAnalyzing: !!current, mode: current?.mode, progress: current?.progress };
}

module.exports = {
  startAnalysis,
  cancelAnalysis,
  getAnalysisStatus,
};
