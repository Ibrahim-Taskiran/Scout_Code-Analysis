import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { scanDirectory } from '../src/main/file-scanner.js';
import { runQuickScan } from '../src/main/quick-scanner.js';

const ALL = ['security', 'performance', 'codeQuality', 'testCoverage', 'architecture'];
let folder;

const scan = async (sources, options = { language: 'en' }) => {
  for (const [relativePath, content] of Object.entries(sources)) {
    const full = path.join(folder, relativePath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  const { files } = await scanDirectory(folder);
  return runQuickScan(folder, files, ALL, options);
};
const messages = ({ issues }, category) => issues.filter((i) => i.category === category).map((i) => i.message);

beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-scan-')); });
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

describe('quick scanner', () => {
  it('finds secrets, eval and empty catch blocks at their line', async () => {
    const { issues, scores } = await scan({
      'a.js': 'const x = 1;\nconst password = "hunter22";\neval(input);\ntry { go(); } catch (e) {\n}\n',
    });
    expect(issues).toMatchObject([
      { category: 'architecture', file: 'README.md' },
      { category: 'testCoverage', severity: 'high' },
      { category: 'security', severity: 'high', line: 2 },
      { category: 'security', severity: 'critical', line: 3 },
      { category: 'codeQuality', severity: 'high', line: 4 },
    ]);
    expect(scores.performance).toBe(10);
    expect(scores.security).toBeLessThan(8);
  });

  it('counts loop depth without braces and does not add up loops that follow each other', async () => {
    const flat = Array.from({ length: 10 }, () => 'for x in y:\n    go(x)\n').join('');
    expect(messages(await scan({ 'flat.py': flat }), 'performance')).toEqual([]);

    const deep = 'for a in x:\n  for b in x:\n    for c in x:\n      for d in x:\n        go()\n';
    expect(messages(await scan({ 'deep.py': deep }), 'performance')).toEqual(['4 nested loops. This gets very slow as the data grows.']);
  });

  it('reports only real import cycles', async () => {
    const result = await scan({
      'a.js': "import './side'; import b from './b';",
      'b.js': "import a from './a';",
      'c.js': "import a from './a'; import b from './b';",
    });
    expect(messages(result, 'architecture').filter((m) => m.startsWith('Circular'))).toEqual(['Circular dependency: a.js -> b.js -> a.js']);
  });

  it('scores test files against source files', async () => {
    expect((await scan({ 'src/a.js': 'a()' })).scores.testCoverage).toBe(1);
    expect((await scan({ 'src/a.js': 'a()', 'tests/a.test.js': 'a()' })).scores.testCoverage).toBe(10);
  });

  it('finds .env files but not their examples', async () => {
    const { issues } = await scan({ 'api/.env': 'KEY=1', '.env.example': 'KEY=' });
    expect(issues.filter((issue) => issue.category === 'security').map((issue) => issue.file)).toEqual(['api/.env']);
  });

  it('writes messages in the chosen language and can be cancelled', async () => {
    const sources = { 'a.js': 'eval(input);' };
    expect(messages(await scan(sources, { language: 'tr' }), 'security')[0]).toContain('dışarıdan gelen metin');
    await expect(scan(sources, { signal: AbortSignal.abort() })).rejects.toThrow();
  });
});
