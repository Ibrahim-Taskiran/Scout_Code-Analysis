'use strict';

const { execFile } = require('child_process');
const { promisify } = require('util');

const run = promisify(execFile);

/**
 * Run git in a project folder and return its NUL separated output as a list.
 * fsmonitor is off because a project's own config could name any program there.
 */
async function gitList(folder, args, signal) {
  const { stdout } = await run('git', ['-C', folder, '-c', 'core.fsmonitor=false', ...args], {
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
    signal,
  });
  return stdout.split('\0').map((item) => item.trim()).filter(Boolean);
}

/**
 * Files of a git project that .gitignore does not exclude, relative to the folder.
 * @param {string} folder
 * @returns {Promise<string[]|null>} null when the folder is not in a git project, or git is not installed
 */
async function listProjectFiles(folder) {
  try {
    const files = await gitList(folder, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
    return files.length > 0 ? files : null;
  } catch {
    return null;
  }
}

/**
 * Branches to compare with, the usual main branch first.
 * @param {string} folder
 * @returns {Promise<string[]>} empty when the folder is not a git project
 */
async function listBranches(folder) {
  try {
    // origin/HEAD is only a pointer to another branch
    const format = '%(if)%(symref)%(then)%(else)%(refname:short)%(end)%00';
    const branches = await gitList(folder, ['for-each-ref', `--format=${format}`, 'refs/heads', 'refs/remotes']);
    const main = ['main', 'master', 'origin/main', 'origin/master'].filter((name) => branches.includes(name));
    return [...new Set([...main, ...branches])];
  } catch {
    return [];
  }
}

/**
 * Lines that changed since the current work left a branch, with uncommitted and new files.
 * @param {string} folder
 * @param {string} base - A branch from listBranches
 * @param {AbortSignal} [signal]
 * @returns {Promise<Map<string, Array<[number, number]>>>} Ranges of changed lines of each file
 */
async function listChanges(folder, base, signal) {
  // Only a known branch name may reach the git command line
  if (!(await listBranches(folder)).includes(base)) throw new Error('unknownBranch');

  const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules', '--merge-base', '--relative', '--diff-filter=ACMR'];
  const files = await gitList(folder, [...diff, '--name-only', '-z', base], signal);
  const patch = (await gitList(folder, [...diff, '--unified=0', base], signal)).join('');
  // The patch has one section for each name, in the same order. Names inside it can be escaped, so they are not read
  const sections = patch.split(/^diff --git /m).slice(1);
  const changes = new Map(files.map((file, i) => [
    file,
    [...sections[i].matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)].map(([, start, count = 1]) => (
      [Number(start), Number(start) + Math.max(Number(count) - 1, 0)]
    )),
  ]));
  for (const file of await gitList(folder, ['ls-files', '-z', '--others', '--exclude-standard'], signal)) {
    changes.set(file, [[1, Infinity]]);
  }
  return changes;
}

module.exports = {
  gitList,
  listBranches,
  listChanges,
  listProjectFiles,
};
