'use strict';

const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pipeline } = require('stream/promises');
const { promisify } = require('util');
const ollamaService = require('./ollama-service');

const run = promisify(execFile);

/**
 * Places to look for the Ollama program. A fresh install is not on the PATH of a running app,
 * so the default install folder is checked too.
 */
const CANDIDATES = {
  win32: ['ollama', path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe')],
  darwin: ['ollama', '/Applications/Ollama.app/Contents/Resources/ollama'],
};

/** @returns {Promise<string|null>} A command that starts Ollama, or null when it is not installed */
async function findOllama() {
  for (const command of CANDIDATES[process.platform] || ['ollama']) {
    try {
      await run(command, ['--version'], { timeout: 10000, windowsHide: true });
      return command;
    } catch {
      // Try the next place
    }
  }
  return null;
}

/** Download a file into a new private folder, so that no other program can prepare its path. */
async function download(url, onPercent) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);

  const total = Number(response.headers.get('content-length'));
  let received = 0;
  let percent = 0;
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'scout-'));
  const file = path.join(dir, path.basename(url));
  await pipeline(response.body, async function* (source) {
    for await (const chunk of source) {
      received += chunk.length;
      const now = total ? Math.round((received / total) * 100) : 0;
      if (now !== percent) onPercent(percent = now);
      yield chunk;
    }
  }, fs.createWriteStream(file));
  return file;
}

/**
 * Install Ollama with its official installer, if it is missing.
 * @param {Function} onProgress - Callback: ({step, percent})
 * @returns {Promise<void>}
 */
async function installOllama(onProgress) {
  if (!(await findOllama())) {
    const url = {
      win32: 'https://ollama.com/download/OllamaSetup.exe',
      darwin: 'https://ollama.com/download/Ollama-darwin.zip',
    }[process.platform];
    // The Linux script asks for the sudo password, which needs a terminal
    if (!url) throw new Error('installManually');

    onProgress({ step: 'downloading', percent: 0 });
    const file = await download(url, (percent) => onProgress({ step: 'downloading', percent }));
    onProgress({ step: 'installing', percent: 100 });
    try {
      if (process.platform === 'win32') {
        await run(file, ['/VERYSILENT', '/NORESTART'], { timeout: 600000 });
      } else {
        await run('unzip', ['-o', file, '-d', '/Applications'], { timeout: 120000 });
      }
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  }
  if (!(await ensureOllamaRunning())) throw new Error('ollamaUnreachable');
}

/**
 * Ensure the Ollama background service is running.
 * @returns {Promise<boolean>} false when it is not installed or does not answer
 */
async function ensureOllamaRunning() {
  if ((await ollamaService.checkConnection()).running) return true;

  const command = await findOllama();
  if (!command) return false;
  spawn(command, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true })
    .on('error', (err) => console.warn('[OllamaInstaller] Failed to start ollama:', err.message))
    .unref();

  // Wait up to 5 seconds for service to respond
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    if ((await ollamaService.checkConnection()).running) return true;
  }
  return false;
}

module.exports = {
  installOllama,
  ensureOllamaRunning,
};
