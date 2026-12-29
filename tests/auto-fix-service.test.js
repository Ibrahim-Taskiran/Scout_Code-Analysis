import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { applyFix, generateFix } from '../src/main/auto-fix-service.js';

let base;
let project;
const file = (name) => path.join(project, name);
const fix = (name, original, suggested) => applyFix(project, name, original, suggested, path.join(base, 'backups'));

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-fix-'));
  project = path.join(base, 'project');
  fs.mkdirSync(project);
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

describe('auto-fix', () => {
  it('changes a file given by its path inside the project, and backs it up', () => {
    fs.writeFileSync(file('a.js'), 'const a = eval(x);\r\nconst b = 1;\r\n');
    const { backupPath } = fix('a.js', 'eval(x)', 'JSON.parse(x)');
    expect(fs.readFileSync(file('a.js'), 'utf-8')).toBe('const a = JSON.parse(x);\r\nconst b = 1;\r\n');
    expect(fs.readFileSync(backupPath, 'utf-8')).toContain('eval(x)');
  });

  it('writes $ signs of the fix as they are', () => {
    fs.writeFileSync(file('a.js'), 'const re = old;');
    fix('a.js', 'old', "s.replace(/x/, '$&$1')");
    expect(fs.readFileSync(file('a.js'), 'utf-8')).toBe("const re = s.replace(/x/, '$&$1');");
  });

  it('keeps the indentation of the file when the model dropped it', () => {
    fs.writeFileSync(file('a.py'), 'def f():\n    if x:\n        go()\n');
    fix('a.py', 'if x:\n    go()', 'if x and y:\n    go()');
    expect(fs.readFileSync(file('a.py'), 'utf-8')).toBe('def f():\n    if x and y:\n        go()\n');
  });

  it('refuses files outside the project, also through a link', () => {
    fs.mkdirSync(path.join(base, 'other'));
    fs.writeFileSync(path.join(base, 'other', 'secret.js'), 'const a = 1;');
    fs.symlinkSync(path.join(base, 'other'), file('link'), 'junction');
    for (const name of ['../other/secret.js', path.join(base, 'other', 'secret.js'), 'link/secret.js']) {
      expect(() => fix(name, 'const a = 1;', 'hacked')).toThrow('outsideProject');
    }
    expect(fs.readFileSync(path.join(base, 'other', 'secret.js'), 'utf-8')).toBe('const a = 1;');
  });

  it('changes nothing when the place is missing, empty or not unique', async () => {
    const content = 'go();\nstop();\ngo();\n';
    fs.writeFileSync(file('a.js'), content);
    expect(() => fix('a.js', 'other();', 'x')).toThrow('codeNotFound');
    expect(() => fix('a.js', '', 'x')).toThrow('codeNotFound');
    expect(() => fix('a.js', 'go();', 'x')).toThrow('codeAmbiguous');
    await expect(generateFix('a.js', 'issue', '', 'model')).rejects.toThrow('codeNotFound');
    expect(fs.readFileSync(file('a.js'), 'utf-8')).toBe(content);
  });

  it('does not touch a file that is not UTF-8', () => {
    const windows1254 = Buffer.from([0x61, 0x3d, 0x22, 0xfe, 0x22]); // a="ş"
    fs.writeFileSync(file('a.js'), windows1254);
    expect(() => fix('a.js', 'a=', 'b=')).toThrow('notUtf8');
    expect(fs.readFileSync(file('a.js')).equals(windows1254)).toBe(true);
  });
});
