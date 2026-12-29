'use strict';

const { execFile } = require('child_process');
const { promisify } = require('util');

const run = promisify(execFile);

/**
 * Run git in a project folder and return its NUL separated output as a list.
 * fsmonitor is off because a project's own config could name any program there.
 */
async function gitList(folder, args) {
  const { stdout } = await run('git', ['-C', folder, '-c', 'core.fsmonitor=false', ...args], {
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  });
  return stdout.split('\0').filter(Boolean);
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

module.exports = {
  gitList,
  listProjectFiles,
};
