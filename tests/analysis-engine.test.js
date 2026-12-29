import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import { startMockOllama } from './helpers/mock-ollama.js';

// Node's own require, so that these are the same module objects that the engine uses
const require = createRequire(import.meta.url);
require('../src/main/notification-service').notifyAnalysisComplete = () => {};
const database = require('../src/main/database');
const engine = require('../src/main/analysis-engine');

const ALL = ['security', 'performance', 'codeQuality', 'testCoverage', 'architecture'];
const review = (issues = []) => JSON.stringify({ scores: Object.fromEntries(ALL.map((c) => [c, 6])), issues });

let base;
let folder;
let ollama;
let events;

const reports = () => database.getAllProjects().map((project) => ({
  project,
  scores: Object.fromEntries(database.getAnalysisResults(project.id).map(({ category, score }) => [category, score])),
  issues: database.getSuggestions(project.id),
}));
const reviewedFiles = () => ollama.generated.map(({ prompt }) => prompt.match(/^File: (.*)$/m)[1]);

const start = (config = {}) => engine.startAnalysis(
  { folderPath: folder, mode: 'fast', categories: ALL, language: 'en', ...config },
  (channel, data) => events.push([channel, data])
);
const write = (name, content) => {
  fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
  fs.writeFileSync(path.join(folder, name), content);
};

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-test-'));
  folder = path.join(base, 'project');
  fs.mkdirSync(folder);
  events = [];
  database.initDatabase(path.join(base, 'scout.db'));
  database.saveSettings({ fastModeModel: 'test-model', deepModeModel: 'test-model' });
});

afterEach(() => {
  ollama?.stop();
  ollama = null;
  database.closeDatabase();
  fs.rmSync(base, { recursive: true, force: true });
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
    const [report] = reports();
    expect(report.scores).toEqual(Object.fromEntries(ALL.map((c) => [c, 6])));
    expect(report.issues).toMatchObject([{ filePath: 'a.js', lineNumber: 3, severity: 'high' }]);
    expect(events.at(-1)).toEqual(['analysis:complete', { projectId: 1 }]);
  });

  it('never invents scores when the model gives no valid answer', async () => {
    write('a.js', 'const a = 1;');
    ollama = await startMockOllama({ answer: () => 'Sorry, I cannot help with that.' });

    await expect(start()).rejects.toThrow('did not return a valid answer');
    expect(ollama.generated).toHaveLength(2); // asked once more
    expect(reports()).toHaveLength(0);
  });

  it('reports how many files were really reviewed', async () => {
    write('a.js', 'const a = 1;');
    write('b.js', 'const b = "broken";');
    ollama = await startMockOllama({ answer: (body) => (body.prompt.includes('broken') ? '{' : review()) });

    await start();
    expect(reports()[0].project).toMatchObject({ analyzedFiles: 1, totalFiles: 2 });
  });

  it('sets a context window that the longest prompt fits in', async () => {
    write('big.js', Array.from({ length: 3000 }, (_, i) => `function f${i}() { return ${i}; }`).join('\n'));
    ollama = await startMockOllama({ answer: () => review() });

    await start({ mode: 'deep' });
    for (const { prompt, options } of ollama.generated) {
      expect(prompt.length / 3 + options.num_predict).toBeLessThan(options.num_ctx);
    }
  });

  it('stops at once, saves nothing when no file is done, and lets a new analysis start', async () => {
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
    expect(reports()).toHaveLength(1);
  });

  it('reviews the riskiest file first and keeps the finished files when stopped', async () => {
    write('a.js', 'const a = 1;');
    write('b.js', 'eval(input);');
    let called;
    const secondFile = new Promise((resolve) => { called = resolve; });
    ollama = await startMockOllama({
      answer: (_body, count) => {
        if (count === 1) return review();
        called();
        return new Promise(() => {});
      },
    });

    const run = start();
    await secondFile;
    engine.cancelAnalysis();
    expect(await run).toBe(1);
    expect(reviewedFiles()).toEqual(['b.js', 'a.js']);
    expect(reports()[0].project).toMatchObject({ analyzedFiles: 1, totalFiles: 2 });
  });

  it('asks again only for the files that changed', async () => {
    write('a.js', 'const a = 1;');
    write('b.js', 'const b = 1;');
    ollama = await startMockOllama({ answer: () => review() });
    await start();
    await start();
    expect(ollama.generated).toHaveLength(2);

    write('b.js', 'const b = 2;');
    await start();
    expect(reviewedFiles()).toEqual(['a.js', 'b.js', 'b.js']);
    expect(reports().map(({ project }) => project.analyzedFiles)).toEqual([2, 2, 2]);

    await start({ mode: 'deep' });
    expect(ollama.generated).toHaveLength(5);
  });

  it('sends no documents, data, generated files or files that .gitignore excludes', async () => {
    for (const name of ['src/a.js', 'README.md', 'data.json', '.env', 'lib/x.min.js', 'out/gen.js', 'node_modules/m/i.js']) {
      write(name, 'const a = 1;');
    }
    write('.gitignore', 'out/\n.env\n');
    execFileSync('git', ['init', '-q', folder]);
    ollama = await startMockOllama({ answer: () => review() });

    await start();
    expect(reviewedFiles()).toEqual(['src/a.js']);
    await start({ mode: 'quick' });
    expect(reports()[0].issues.map((issue) => issue.filePath)).not.toContain('.env');
  });

  it('reviews only the lines that changed against a branch', async () => {
    const git = (...args) => execFileSync('git', ['-C', folder, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'ignore' });
    const lines = Array.from({ length: 200 }, (_, i) => `const v${i + 1} = eval(x);`);
    write('ğ b.js', lines.join('\n'));
    write('same.js', 'const s = 1;');
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('commit', '-qm', 'one');
    git('switch', '-qc', 'work');
    lines[149] = 'const changed = eval(y);';
    write('ğ b.js', lines.join('\n'));
    git('commit', '-qam', 'two');
    write('new.js', 'const n = eval(z);');

    const finding = (originalCode) => ({ category: 'security', severity: 'high', message: 'm', originalCode, suggestedCode: '' });
    ollama = await startMockOllama({
      answer: () => review([finding('const v140 = eval(x);'), finding('const changed = eval(y);'), finding('const n = eval(z);')]),
    });
    await start({ mode: 'changes', base: 'main' });

    expect(reviewedFiles().toSorted()).toEqual(['new.js', 'ğ b.js']);
    const { prompt } = ollama.generated.find((request) => request.prompt.includes('File: ğ b.js'));
    expect(prompt).toContain('const v140 = ');
    expect(prompt).not.toContain('const v100 = ');
    expect(reports()[0].issues.map((issue) => [issue.filePath, issue.lineNumber]).toSorted()).toEqual([['new.js', 1], ['ğ b.js', 150]]);

    await expect(start({ mode: 'changes', base: '--output=x' })).rejects.toThrow('unknownBranch');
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
