'use strict';

const fs = require('fs');
const path = require('path');
const { AUTO_FIX_SCHEMA, buildAutoFixPrompt } = require('./prompts/autofix-prompt');
const { detectLanguage } = require('./file-scanner');
const ollamaService = require('./ollama-service');

/**
 * Generate a code fix using Ollama AI.
 * @param {string} filePath - Path of the file, used to detect the language
 * @param {string} issue - Description of the issue to fix
 * @param {string} originalCode - The original code snippet containing the issue
 * @param {string} model - Ollama model to use
 * @returns {Promise<{original: string, suggested: string}>}
 */
async function generateFix(filePath, issue, originalCode, model) {
  if (!originalCode?.trim()) throw new Error('codeNotFound');

  const language = detectLanguage(path.extname(filePath)) || 'Unknown';
  const prompt = buildAutoFixPrompt(originalCode, issue, language);
  const answer = await ollamaService.generateJson(prompt, model, AUTO_FIX_SCHEMA);

  return { original: originalCode, suggested: answer.fixedCode };
}

/** Resolve a project file and refuse anything outside the project folder, also through links. */
function resolveInside(projectRoot, filePath) {
  const root = fs.realpathSync(projectRoot);
  const target = path.resolve(root, filePath);
  if (!fs.existsSync(target)) throw new Error('fileNotFound');

  const relative = path.relative(root, fs.realpathSync(target));
  if (!relative || relative.split(path.sep)[0] === '..' || path.isAbsolute(relative)) {
    throw new Error('outsideProject');
  }
  return { target: path.join(root, relative), relative };
}

/**
 * Replace the one place where `original` occurs. Falls back to matching whole lines without
 * their indentation, because models often drop it; the replacement then gets the file's indentation.
 */
function replaceOnce(content, original, suggested) {
  const start = content.indexOf(original);
  if (start !== -1) {
    if (content.indexOf(original, start + 1) !== -1) throw new Error('codeAmbiguous');
    return content.slice(0, start) + suggested + content.slice(start + original.length);
  }

  const lines = content.split('\n');
  const wanted = original.trim().split('\n').map((line) => line.trim());
  const matches = [];
  for (let i = 0; i + wanted.length <= lines.length; i++) {
    if (wanted.every((line, j) => lines[i + j].trim() === line)) matches.push(i);
  }
  if (matches.length === 0) throw new Error('codeNotFound');
  if (matches.length > 1) throw new Error('codeAmbiguous');

  const indentOf = (line) => line.match(/^\s*/)[0];
  const from = indentOf(original);
  const to = indentOf(lines[matches[0]]);
  const indented = suggested.split('\n').map((line) => (
    line.trim() ? to + (line.startsWith(from) ? line.slice(from.length) : line) : line
  ));
  lines.splice(matches[0], wanted.length, ...indented);
  return lines.join('\n');
}

/**
 * Apply a code fix to a file of the project. The old file is copied to the backup folder first.
 * @param {string} projectRoot - Absolute path of the analyzed project
 * @param {string} filePath - File path relative to the project
 * @param {string} originalCode - The original code to replace
 * @param {string} suggestedCode - The suggested code to write
 * @param {string} backupRoot - Folder for copies of the changed files
 * @returns {{backupPath: string}}
 */
function applyFix(projectRoot, filePath, originalCode, suggestedCode, backupRoot) {
  if (!originalCode?.trim()) throw new Error('codeNotFound');
  const { target, relative } = resolveInside(projectRoot, filePath);

  const raw = fs.readFileSync(target);
  const content = raw.toString('utf-8');
  // Writing back a file in another encoding (such as Windows-1254) would destroy its non-ASCII letters
  if (!Buffer.from(content, 'utf-8').equals(raw)) throw new Error('notUtf8');

  const toLf = (text) => text.replace(/\r\n/g, '\n');
  const fixed = replaceOnce(toLf(content), toLf(originalCode), toLf(suggestedCode));

  const backupPath = path.join(backupRoot, String(Date.now()), relative);
  fs.cpSync(target, backupPath);
  fs.writeFileSync(target, content.includes('\r\n') ? fixed.replace(/\n/g, '\r\n') : fixed, 'utf-8');
  return { backupPath };
}

module.exports = {
  generateFix,
  applyFix,
};
