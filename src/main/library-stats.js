'use strict';

/**
 * Library statistics module.
 * Aggregates language statistics from all analyzed projects.
 */

const database = require('./database');
const { scanDirectory } = require('./file-scanner');

const statsCache = new Map();
const CACHE_TTL_MS = 30000; // 30 seconds cache TTL

/**
 * Get aggregated language statistics from all analyzed projects.
 * Scans each project folder that still exists, once per folder no matter how often it was analyzed.
 * @returns {Promise<{languages: Object, totalFiles: number, avgScore: number}>}
 */
async function getLibraryStats() {
  const projects = database.getAllProjects();
  const settings = database.getSettings();
  const languages = {};
  let totalFiles = 0;

  for (const folderPath of new Set(projects.map((project) => project.folderPath))) {
    try {
      let entry = statsCache.get(folderPath);
      if (!entry || Date.now() - entry.timestamp > CACHE_TTL_MS) {
        entry = {
          data: await scanDirectory(folderPath, settings.excludedFolders, settings.excludedFileTypes),
          timestamp: Date.now(),
        };
        statsCache.set(folderPath, entry);
      }
      totalFiles += entry.data.totalCount;
      for (const [language, count] of Object.entries(entry.data.languages)) {
        languages[language] = (languages[language] || 0) + count;
      }
    } catch (err) {
      console.warn(`[LibraryStats] Failed to scan ${folderPath}: ${err.message}`);
    }
  }

  const avgScore = projects.reduce((sum, project) => sum + project.overallScore, 0) / (projects.length || 1);
  return { languages, totalFiles, avgScore };
}

module.exports = {
  getLibraryStats,
};
