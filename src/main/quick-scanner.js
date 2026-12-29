'use strict';

const fs = require('fs');
const path = require('path');
const { round1 } = require('./chunking-service');
const { gitList, listProjectFiles } = require('./git');
const { t } = require('./i18n');

const JS_EXTENSIONS = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'];
const CODE_EXTENSIONS = [...JS_EXTENSIONS, '.py', '.java', '.cs', '.go', '.rb', '.php', '.rs', '.cpp', '.c', '.swift', '.kt', '.dart', '.vue', '.svelte'];
const TEST_FILE = /(^|\/)(tests?|specs?|__tests__)\/|(^|\/)test_[^/]+$|[._-](test|spec)\.\w+$|Tests?\.(cs|java|kt)$/;

const SECRET = /(?:password|passwd|pwd|secret|auth_token)['"]?\s*[:=]\s*['"`]([^\s'"`]{3,})['"`]/i;
const API_KEY = /(?:api[_-]?key|client[_-]?secret|access[_-]?token)['"]?\s*[:=]\s*['"`]([^\s'"`]{8,})['"`]/i;
const PLACEHOLDER = /^(?:x+|\*+|<.*|\$\{.*|\{\{.*|your.*|change.?me.*|example.*|placeholder.*|test.*|password|secret)$/i;
// Also given to git, so only syntax that both regex engines know
const KNOWN_KEY = '(AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|sk_live_[0-9a-zA-Z]{24}|sk-[0-9A-Za-z_-]{32}|gh[pousr]_[0-9a-zA-Z]{36}|github_pat_[0-9A-Za-z_]{60}|xox[abprs]-[0-9A-Za-z-]{20}|hf_[0-9A-Za-z]{30}|-----BEGIN [A-Z ]*PRIVATE KEY-----)';
const KNOWN_KEY_REGEX = new RegExp(KNOWN_KEY);
const SECRET_FILE = /(^|\/)(\.env(?!.*(example|template|sample))[^/]*|id_rsa|id_ed25519|credentials\.json|[^/]*service-?account[^/]*\.json|[^/]+\.(pem|p12|pfx|jks|keystore))$/i;
// A web address such as /home/news is not a personal path, so the name must be followed by another folder
const PERSONAL_PATH = /(?:\b[A-Za-z]:[\\/]+[Uu]sers[\\/]+|(?<![\w.])\/(?:home|Users)\/)(?!(?:Public|user|username|you|runner|name)\b)\w[\w.-]*[\\/]/;
const COMMENT = /^\s*(\/\/|\*|#)/;

/** Calls that are safe only when no outside data reaches them. */
const DANGEROUS_CALLS = {
  js: [
    /\bnew\s+Function\s*\(/,
    /\bexec(?:Sync)?\s*\(\s*(?=`[^`]*\$\{|(['"]).*?\1\s*\+)/,
    /\.innerHTML\s*=(?!=)|\bdangerouslySetInnerHTML\b/,
    /\brejectUnauthorized\s*:\s*false/,
  ],
  py: [
    /\bpickle\.loads?\s*\(/,
    /\bos\.system\s*\(/,
    /\bshell\s*=\s*True/,
    /\bverify\s*=\s*False/,
    /\byaml\.load\s*\((?!.*Loader)/,
  ],
};
const SYNC_FS = /\bfs\.(?:readFile|writeFile|exists|readdir|stat|unlink|mkdir|copyFile)Sync\b/;
const LOOP = /^\s*(?:async\s+)?(?:for|foreach|while|do)\b|\.(?:forEach|filter|reduce)\s*\(/;
const MAX_LOOP_DEPTH = 3;

const PENALTY = { critical: 2.5, high: 1.5, medium: 0.6, low: 0.2 };

const isTest = (file) => TEST_FILE.test(file.relativePath);

/**
 * Run Quick Scan static analysis on project files.
 * @param {string} folderPath - Absolute path to the project root
 * @param {Array} files - Array of scanned file objects { path, relativePath, extension, language, size }
 * @param {string[]} categories - Selected categories to analyze
 * @param {Object} [options]
 * @param {string} [options.language] - 'tr' or 'en', the language of the messages
 * @param {Function} [options.onProgress] - Called with (fileIndex, currentFile)
 * @param {AbortSignal} [options.signal]
 * @param {boolean} [options.publish] - Check what must not become public instead of the code quality
 * @returns {Promise<{scores: Object, issues: Array}>}
 */
async function runQuickScan(folderPath, files, categories, { language = 'tr', onProgress, signal, publish } = {}) {
  const issues = [];
  const add = (category, severity, key, { file, line = 1, code, ...params }) => {
    if (!categories.includes(category)) return;
    issues.push({
      category,
      severity,
      message: t(language, `scan.${key}.message`, params),
      file,
      line,
      originalCode: code,
      suggestedCode: t(language, `scan.${key}.fix`, params),
    });
  };

  checkProject(folderPath, files, add);
  if (publish) await checkPublishProject(folderPath, add, signal);
  else checkTests(folderPath, files, add);

  const contents = new Map();
  for (const [index, file] of files.entries()) {
    signal?.throwIfAborted();
    onProgress?.(index, file.relativePath);

    let content;
    try {
      content = await fs.promises.readFile(file.path, 'utf-8');
    } catch {
      continue;
    }
    contents.set(file.relativePath, content);
    (publish ? checkPublishFile : checkFile)(file, content, add);
  }

  if (!publish) checkCircularDependencies(contents, add);
  return { scores: scoreCategories(files, issues, categories), issues };
}

/**
 * Put the files with the most severe static findings first, so that a stopped analysis has seen what matters most.
 * @param {Array} files
 * @returns {Promise<Array>}
 */
async function sortByRisk(files) {
  const risks = new Map();
  for (const file of files) {
    let risk = 0;
    const content = await fs.promises.readFile(file.path, 'utf-8').catch(() => '');
    checkFile(file, content, (_category, severity) => { risk += PENALTY[severity]; });
    risks.set(file, risk);
  }
  return files.toSorted((a, b) => risks.get(b) - risks.get(a));
}

/** Start each category at 10 and lower it with a soft curve for each issue. */
function scoreCategories(files, issues, categories) {
  return Object.fromEntries(categories.map((category) => {
    if (category === 'testCoverage') return [category, testScore(files)];
    const penalty = issues
      .filter((issue) => issue.category === category)
      .reduce((sum, issue) => sum + PENALTY[issue.severity], 0);
    return [category, Math.max(1, round1(10 / (1 + Math.pow(penalty / 7, 0.85))))];
  }));
}

function countTests(files) {
  const code = files.filter((file) => CODE_EXTENSIONS.includes(file.extension));
  const tests = code.filter(isTest).length;
  return { tests, sources: code.length - tests };
}

/** One test file for three source files is a full score. This is a ratio, not a measured coverage. */
function testScore(files) {
  const { tests, sources } = countTests(files);
  return sources === 0 ? 10 : Math.max(1, Math.min(10, round1((tests / sources) * 30)));
}

function checkProject(folderPath, files, add) {
  for (const { extension, relativePath } of files) {
    if (extension === '.env') add('security', 'critical', 'env', { file: relativePath, code: relativePath });
  }

  if (!fs.readdirSync(folderPath).some((item) => item.toLowerCase().startsWith('readme'))) {
    add('architecture', 'medium', 'readme', { file: 'README.md' });
  }
}

function checkTests(folderPath, files, add) {
  const counts = countTests(files);
  if (testScore(files) < 7) {
    add('testCoverage', counts.tests === 0 ? 'high' : 'medium', 'tests', { file: path.basename(folderPath), ...counts });
  }
}

/** Things that must be right before a project becomes public, including its old commits. */
async function checkPublishProject(folderPath, add, signal) {
  if (!fs.readdirSync(folderPath).some((item) => /^(licen[cs]e|copying|unlicense)/i.test(item))) {
    add('architecture', 'medium', 'license', { file: 'LICENSE' });
  }

  for (const file of await listProjectFiles(folderPath) ?? []) {
    if (SECRET_FILE.test(file) && !/(^|\/)\.env/i.test(file)) add('security', 'critical', 'keyFile', { file, code: file });
  }

  const history = ['log', '--all', '--name-only', '-z', '--format='];
  let addedFiles;
  let filesWithKeys;
  try {
    addedFiles = await gitList(folderPath, [...history, '--diff-filter=A'], signal);
    filesWithKeys = await gitList(folderPath, [...history, '--no-textconv', `-G${KNOWN_KEY}`], signal);
  } catch {
    signal?.throwIfAborted();
    return; // Not a git project, so there is no history
  }
  for (const file of new Set([...addedFiles.filter((name) => SECRET_FILE.test(name)), ...filesWithKeys])) {
    add('security', 'critical', 'history', { file, code: `git log --all -- "${file}"`, name: file });
  }
}

function checkPublishFile(file, content, add) {
  const lines = content.split('\n');
  const at = locate(file, lines);
  const isCode = CODE_EXTENSIONS.includes(file.extension);

  checkSecrets(lines, at, add, isCode);
  lines.forEach((line, i) => {
    if (PERSONAL_PATH.test(line)) add('security', 'medium', 'personalPath', at(i));
  });
  if (!isCode) return;

  checkDangerousCalls(file, lines, at, add);
  lines.forEach((line, i) => {
    if (/\b(?:it|test|describe)\.only\s*\(/.test(line)) add('codeQuality', 'high', 'onlyTest', at(i));
    if (/^\s*(?:debugger\s*;?\s*$|breakpoint\(\)|(?:import pdb|pdb\.set_trace))/.test(line)) add('codeQuality', 'high', 'debugger', at(i));
    if (/(?:\/\/|#|\*).*\b(?:TODO|FIXME|HACK)\b/.test(line)) add('codeQuality', 'low', 'todo', at(i));
  });
  const logs = lines.flatMap((line, i) => (/\bconsole\.log\s*\(/.test(line) && !COMMENT.test(line) ? i : []));
  if (logs.length > 0 && !isTest(file)) add('codeQuality', 'low', 'consoleLog', at(logs[0], { count: logs.length }));
}

/** Place of a finding: called with the index of its line. */
function locate(file, lines) {
  return (index, extra) => ({ file: file.relativePath, line: index + 1, code: lines[index].trim(), ...extra });
}

function checkFile(file, content, add) {
  const lines = content.split('\n');
  const at = locate(file, lines);
  const isCode = CODE_EXTENSIONS.includes(file.extension);
  const isJs = JS_EXTENSIONS.includes(file.extension);

  if (lines.length > 1000) {
    add('architecture', 'medium', 'bigFile', { file: file.relativePath, lines: lines.length });
  }
  if (!['.md', '.json', '.yml', '.yaml'].includes(file.extension)) checkSecrets(lines, at, add, isCode);
  if (!isCode) return;

  checkDangerousCalls(file, lines, at, add);
  lines.forEach((line, i) => {
    if (COMMENT.test(line)) return;
    if (isJs && !isTest(file) && !file.relativePath.startsWith('scripts/') && SYNC_FS.test(line)) {
      add('performance', 'medium', 'syncFs', at(i));
    }
    if (/\bSELECT\s.*?\sFROM\s+\w+/i.test(line) && !/\bLIMIT\b|WHERE id =/i.test(line)) {
      add('performance', 'low', 'sqlLimit', at(i));
    }
  });

  if (isJs) {
    for (const match of content.matchAll(/catch\s*(?:\([^)]*\)\s*)?\{\s*\}/g)) {
      add('codeQuality', 'high', 'emptyCatch', at(content.slice(0, match.index).split('\n').length - 1));
    }
  }
  checkNestedLoops(file, lines, at, add);
  checkLongFunctions(lines, at, add);
}

/** Reports show only the first letters of a secret, because reports are shared. */
function checkSecrets(lines, at, add, isCode) {
  const hidden = (i, value) => at(i, { code: lines[i].trim().replace(value, () => `${value.slice(0, 3)}…`) });
  // In data files such as translations, "password" is often a label, so the value must look like a password
  const isSecret = (value) => value && !PLACEHOLDER.test(value) && (isCode || (value.length >= 6 && /\d/.test(value)));

  lines.forEach((line, i) => {
    const knownKey = line.match(KNOWN_KEY_REGEX)?.[0];
    if (knownKey) return add('security', 'critical', 'apiKey', hidden(i, knownKey));
    if (COMMENT.test(line) || line.includes('process.env')) return;

    const [apiKey, secret] = [line.match(API_KEY)?.[1], line.match(SECRET)?.[1]];
    if (isSecret(apiKey)) add('security', 'critical', 'apiKey', hidden(i, apiKey));
    else if (isSecret(secret)) add('security', 'high', 'secret', hidden(i, secret));
    if (/\bconsole\.log\s*\([^)]*(?:password|secret|key|token|auth|pwd|passwd)[^)]*\)/i.test(line)) add('security', 'low', 'logSecret', at(i));
  });
}

function checkDangerousCalls(file, lines, at, add) {
  if (isTest(file)) return;
  const calls = file.extension === '.py' ? DANGEROUS_CALLS.py : JS_EXTENSIONS.includes(file.extension) ? DANGEROUS_CALLS.js : [];
  lines.forEach((line, i) => {
    if (COMMENT.test(line)) return;
    if (/\beval\s*\(\s*[^)\s]/.test(line)) add('security', 'critical', 'eval', at(i));
    for (const call of calls) {
      const match = line.match(call);
      if (match) add('security', 'high', 'dangerousCall', at(i, { call: match[0].trim() }));
    }
  });
}

/** Loop depth from the indentation, so it also works for languages without braces. */
function checkNestedLoops(file, lines, at, add) {
  const isJsx = ['.jsx', '.tsx'].includes(file.extension);
  const openLoops = []; // indentation of each open loop

  lines.forEach((line, i) => {
    if (!line.trim() || COMMENT.test(line)) return;
    const indent = line.match(/^\s*/)[0].length;
    while (openLoops.length && openLoops.at(-1) >= indent) openLoops.pop();

    // .map in JSX is rendering, not a hot loop
    if (LOOP.test(line) || (!isJsx && /\.map\s*\(/.test(line))) {
      openLoops.push(indent);
      if (openLoops.length > MAX_LOOP_DEPTH) add('performance', 'high', 'nestedLoop', at(i, { depth: openLoops.length }));
    }
  });
}

function checkLongFunctions(lines, at, add) {
  let start = null;
  let name = '';
  let depth = 0;

  lines.forEach((line, i) => {
    const match = line.match(/(?:function\s+([\w$]+)|const\s+([\w$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>|([\w$]+)\s*\([^)]*\)\s*\{)/);
    if (start === null && match && line.includes('{')) {
      start = i;
      name = match[1] || match[2] || match[3];
    }
    depth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
    if (start !== null && depth <= 0 && line.includes('}')) {
      const length = i - start + 1;
      if (length > 600) add('codeQuality', 'medium', 'longFunction', at(start, { name, length }));
      start = null;
    }
  });
}

function checkCircularDependencies(contents, add) {
  const imports = new Map();
  for (const [file, content] of contents) {
    if (!JS_EXTENSIONS.some((ext) => file.endsWith(ext))) continue;
    const targets = [...content.matchAll(/(?:import\s+.*?from|require\s*\()\s*['"](\.[^'"]+)['"]/g)].map((match) => {
      const target = path.posix.join(path.posix.dirname(file), match[1]);
      const candidates = [target, ...JS_EXTENSIONS.flatMap((ext) => [target + ext, `${target}/index${ext}`])];
      return candidates.find((candidate) => contents.has(candidate));
    });
    imports.set(file, new Set(targets.filter(Boolean)));
  }

  const done = new Set();
  const stack = [];
  const visit = (file) => {
    stack.push(file);
    for (const target of imports.get(file) || []) {
      const start = stack.indexOf(target);
      if (start !== -1) {
        const cycle = [...stack.slice(start), target].join(' -> ');
        add('architecture', 'critical', 'cycle', { file, code: cycle, cycle });
      } else if (!done.has(target)) {
        visit(target);
      }
    }
    stack.pop();
    done.add(file);
  };
  for (const file of imports.keys()) {
    if (!done.has(file)) visit(file);
  }
}

module.exports = {
  runQuickScan,
  sortByRisk,
};
