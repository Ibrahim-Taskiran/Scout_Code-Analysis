'use strict';

const fs = require('fs');
const path = require('path');
const { listProjectFiles } = require('./git');

/** Folders that never hold source code to review. Folders that start with a dot are skipped too. */
const SKIPPED_FOLDERS = ['node_modules', 'dist', 'build', 'docs', 'coverage'];
const GENERATED_FILE = /^(package-lock\.json|pnpm-lock\.yaml)$|\.min\.(js|css)$/i;
const ENV_FILE = /^\.env(?!.*(example|template|sample))/i;

/**
 * Map of file extensions to language names.
 */
const EXTENSION_LANGUAGE_MAP = {
  '.js': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.py': 'Python',
  '.java': 'Java',
  '.cs': 'C#',
  '.go': 'Go',
  '.ts': 'TypeScript',
  '.jsx': 'React',
  '.tsx': 'React TypeScript',
  '.rb': 'Ruby',
  '.php': 'PHP',
  '.rs': 'Rust',
  '.cpp': 'C++',
  '.cc': 'C++',
  '.cxx': 'C++',
  '.hpp': 'C++',
  '.c': 'C',
  '.h': 'C',
  '.swift': 'Swift',
  '.kt': 'Kotlin',
  '.kts': 'Kotlin',
  '.dart': 'Dart',
  '.vue': 'Vue',
  '.html': 'HTML',
  '.htm': 'HTML',
  '.css': 'CSS',
  '.scss': 'SCSS',
  '.sass': 'SCSS',
  '.less': 'LESS',
  '.sql': 'SQL',
  '.sh': 'Shell',
  '.bash': 'Shell',
  '.zsh': 'Shell',
  '.ps1': 'PowerShell',
  '.yaml': 'YAML',
  '.yml': 'YAML',
  '.json': 'JSON',
  '.xml': 'XML',
  '.md': 'Markdown',
  '.markdown': 'Markdown',
  '.r': 'R',
  '.lua': 'Lua',
  '.pl': 'Perl',
  '.ex': 'Elixir',
  '.exs': 'Elixir',
  '.erl': 'Erlang',
  '.scala': 'Scala',
  '.clj': 'Clojure',
  '.hs': 'Haskell',
  '.elm': 'Elm',
  '.svelte': 'Svelte',
  '.tf': 'Terraform',
  '.proto': 'Protobuf',
  '.graphql': 'GraphQL',
  '.gql': 'GraphQL',
  '.dockerfile': 'Dockerfile',
  '.toml': 'TOML',
  '.ini': 'INI',
  '.cfg': 'Config',
  '.env': 'Environment',
};

/**
 * Detect the programming language from a file extension.
 * @param {string} extension - File extension including the dot (e.g., '.js')
 * @returns {string|null} Language name or null if unknown
 */
function detectLanguage(extension) {
  if (!extension) return null;
  const ext = extension.toLowerCase();
  return EXTENSION_LANGUAGE_MAP[ext] || null;
}

/** List all files below a folder, relative to it and with forward slashes. */
function walkDirectory(root, isSkippedFolder, folder = '') {
  let entries;
  try {
    entries = fs.readdirSync(path.join(root, folder), { withFileTypes: true });
  } catch (err) {
    console.warn(`[FileScanner] Cannot read directory: ${folder} — ${err.message}`);
    return [];
  }
  return entries.flatMap((entry) => {
    const relativePath = path.posix.join(folder, entry.name);
    if (!entry.isDirectory()) return relativePath;
    return isSkippedFolder(entry.name) ? [] : walkDirectory(root, isSkippedFolder, relativePath);
  });
}

/**
 * Scan a directory for source code files. In a git project, files excluded by .gitignore are left out.
 * @param {string} folderPath - Absolute path to the folder to scan
 * @param {string[]} excludedFolders - Array of folder names to exclude
 * @param {string[]} excludedFileTypes - Array of file extensions to exclude (e.g., ['.jpg', '.png'])
 * @returns {Promise<{files: Array, totalCount: number, languages: Object}>}
 */
async function scanDirectory(folderPath, excludedFolders = [], excludedFileTypes = []) {
  if (!fs.statSync(folderPath, { throwIfNoEntry: false })?.isDirectory()) throw new Error('folderNotFound');

  const skippedFolders = new Set([...SKIPPED_FOLDERS, ...excludedFolders.map((name) => name.replace(/[/\\]/g, '').trim().toLowerCase())]);
  const isSkippedFolder = (name) => name.startsWith('.') || skippedFolders.has(name.toLowerCase());
  const skippedExtensions = new Set(excludedFileTypes.map((ext) => `.${ext.trim().toLowerCase().replace(/^\./, '')}`));

  const files = [];
  const languages = {};
  for (const relativePath of await listProjectFiles(folderPath) ?? walkDirectory(folderPath, isSkippedFolder)) {
    const folders = relativePath.split('/');
    const name = folders.pop();
    const extension = ENV_FILE.test(name) ? '.env' : path.extname(name).toLowerCase();
    const language = detectLanguage(extension);
    if (!language || skippedExtensions.has(extension) || GENERATED_FILE.test(name) || folders.some(isSkippedFolder)) continue;

    // git also lists links, submodules and deleted files
    const fullPath = path.join(folderPath, relativePath);
    const stat = fs.lstatSync(fullPath, { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;

    files.push({ path: fullPath, relativePath, extension, size: stat.size, language });
    languages[language] = (languages[language] || 0) + 1;
  }
  return { files, totalCount: files.length, languages };
}

module.exports = {
  scanDirectory,
  detectLanguage,
  EXTENSION_LANGUAGE_MAP,
};
