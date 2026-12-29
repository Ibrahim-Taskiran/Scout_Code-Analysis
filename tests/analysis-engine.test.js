import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { startMockOllama } from './helpers/mock-ollama.js';

// Node's own require, so that these are the same module objects that the engine uses
const require = createRequire(import.meta.url);
require('../src/main/notification-service').notifyAnalysisComplete = () => {};
const database = require('../src/main/database');
const engine = require('../src/main/analysis-engine');

const ALL = ['security', 'performance', 'codeQuality', 'testCoverage', 'architecture'];
const review = (issues = []) => JSON.stringify({ scores: Object.fromEntries(ALL.map((c) => [c, 6])), issues });

let folder;
let ollama;
let reports;
let events;

const start = (config = {}) => engine.startAnalysis(
  { folderPath: folder, mode: 'fast', categories: ALL, language: 'en', ...config },
  (channel, data) => events.push([channel, data])
);
const write = (name, content) => {
  fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
  fs.writeFileSync(path.join(folder, name), content);
};

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-test-'));
  reports = [];
  events = [];
  database.getSettings = () => ({
    fastModeModel: 'test-model', deepModeModel: 'test-model', excludedFolders: [], excludedFileTypes: [],
  });
  database.saveReport = (project, scores, issues) => reports.push({ project, scores, issues });
});

afterEach(() => {
  ollama?.stop();
  ollama = null;
  fs.rmSync(folder, { recursive: true, force: true });
});

describe('analysis engine', () => {
  it('asks for every selected category and saves the findings with their real line', async () => {
    write('a.js', 'const a = 1;\nconst b = 2;\n  eval(input);\n');
    ollama = await startMockOllama({
      answer: () => review([{ category: 'codeQuality', severity: 'high', message: 'm', originalCode: 'eval(input);', suggestedCode: 'x' }]),
    });

    expect(await start()).toBe(1);

    expect(ollama.generated[0].format.properties.scores.required).toEqual(ALL);
    for (const category of ALL) expect(ollama.generated[0].prompt).toContain(`- ${category}: `);
    expect(reports[0].scores).toEqual(Object.fromEntries(ALL.map((c) => [c, 6])));
    expect(reports[0].issues).toMatchObject([{ file: 'a.js', line: 3, severity: 'high' }]);
    expect(events.at(-1)).toEqual(['analysis:complete', { projectId: 1 }]);
  });

  it('never invents scores when the model gives no valid answer', async () => {
    write('a.js', 'const a = 1;');
    ollama = await startMockOllama({ answer: () => 'Sorry, I cannot help with that.' });

    await expect(start()).rejects.toThrow('did not return a valid answer');
    expect(ollama.generated).toHaveLength(2); // asked once more
    expect(reports).toHaveLength(0);
  });

  it('reports how many files were really reviewed', async () => {
    write('a.js', 'const a = 1;');
    write('b.js', 'const b = "broken";');
    ollama = await startMockOllama({ answer: (body) => (body.prompt.includes('broken') ? '{' : review()) });

    await start();
    expect(reports[0].project).toMatchObject({ analyzedFiles: 1, totalFiles: 2 });
  });

  it('sets a context window that the longest prompt fits in', async () => {
    write('big.js', Array.from({ length: 3000 }, (_, i) => `function f${i}() { return ${i}; }`).join('\n'));
    ollama = await startMockOllama({ answer: () => review() });

    await start({ mode: 'deep' });
    for (const { prompt, options } of ollama.generated) {
      expect(prompt.length / 3 + options.num_predict).toBeLessThan(options.num_ctx);
    }
  });

  it('cancels at once, saves nothing and lets a new analysis start', async () => {
    write('a.js', 'const a = 1;');
    let called;
    const waiting = new Promise((resolve) => { called = resolve; });
    ollama = await startMockOllama({ answer: () => { called(); return new Promise(() => {}); } });

    const first = start();
    await waiting;
    const before = Date.now();
    engine.cancelAnalysis();
    expect(engine.getAnalysisStatus().isAnalyzing).toBe(false);
    expect(await first).toBe(null);
    expect(Date.now() - before).toBeLessThan(500);
    await expect.poll(() => ollama.abortedCount()).toBe(1);

    expect(await start({ mode: 'quick' })).toBe(1);
    expect(reports).toHaveLength(1);
  });

  it('refuses a second analysis while one is running', async () => {
    write('a.js', 'const a = 1;');
    ollama = await startMockOllama({ answer: () => review() });
    const first = start();
    await expect(start()).rejects.toThrow('alreadyRunning');
    await first;
  });

  it('says that Ollama is unreachable, and still runs a quick scan without it', async () => {
    write('a.js', 'const a = 1;');
    const realFetch = globalThis.fetch;
    globalThis.fetch = () => Promise.reject(new Error('refused'));
    try {
      await expect(start()).rejects.toThrow('ollamaUnreachable');
      expect(await start({ mode: 'quick' })).toBe(1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
