import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import database from '../src/main/database.js';

let dir;
const open = () => database.initDatabase(path.join(dir, 'scout.db'));
const report = {
  name: 'demo', folderPath: 'C:/demo', mode: 'fast', selectedCategories: ['security'], overallScore: 7, analyzedFiles: 1, totalFiles: 2,
};

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scout-db-')); });
afterEach(() => {
  database.closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('database', () => {
  it('saves, renames and deletes a report, with the most severe finding first', () => {
    open();
    const id = database.saveReport(report, { security: 7 }, [
      { file: 'a.js', category: 'security', severity: 'low', message: 'small' },
      { file: 'b.js', category: 'security', severity: 'critical', message: 'big', originalCode: 'x', suggestedCode: 'y', line: 3 },
    ]);
    database.renameProject(id, 'first run');

    expect(database.getProjectById(id)).toMatchObject({ ...report, name: 'first run' });
    expect(database.getAnalysisResults(id)).toMatchObject([{ category: 'security', score: 7 }]);
    expect(database.getSuggestions(id).map((s) => s.message)).toEqual(['big', 'small']);

    database.deleteProject(id);
    expect(database.getAllProjects()).toEqual([]);
    expect(database.getSuggestions(id)).toEqual([]);
  });

  it('saves nothing of a report when a part of it fails', () => {
    open();
    expect(() => database.saveReport(report, { security: 7 }, [{ message: {} }])).toThrow();
    expect(database.getAllProjects()).toEqual([]);
  });

  it('opens a database of version 1.0.0 and keeps its data', () => {
    const old = new DatabaseSync(path.join(dir, 'scout.db'));
    old.exec(`
      CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, folderPath TEXT NOT NULL, analysisDate TEXT,
        mode TEXT, selectedCategories TEXT, overallScore REAL DEFAULT 0, version INTEGER DEFAULT 1);
      INSERT INTO projects (name, folderPath, selectedCategories) VALUES ('old', 'C:/old', '["security"]');
    `);
    old.close();
    open();
    expect(database.getAllProjects()).toMatchObject([{ name: 'old', selectedCategories: ['security'], totalFiles: null }]);
  });

  it('moves the data of the first JSON version', () => {
    fs.writeFileSync(path.join(dir, 'scout-db.json'), JSON.stringify({
      settings: { fastModeModel: 'mistral:7b' },
      projects: [{ id: 5, name: 'json', folderPath: 'C:/json', analysisDate: '2026-01-01', mode: 'fast' }],
      suggestions: [{ id: 1, projectId: 5, message: 'kept' }, { id: 2, projectId: 99, message: 'orphan' }],
    }));
    open();
    expect(database.getSettings().fastModeModel).toBe('mistral:7b');
    expect(database.getSuggestions(5).map((s) => s.message)).toEqual(['kept']);
    expect(fs.existsSync(path.join(dir, 'scout-db.json.bak'))).toBe(true);
  });
});
