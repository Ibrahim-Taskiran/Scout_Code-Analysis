import { describe, expect, it } from 'vitest';
import en from '../src/renderer/locales/en.json';
import tr from '../src/renderer/locales/tr.json';
import { buildReportHtml, exportToMarkdown } from '../src/main/export-service.js';
import { buildChatPrompt } from '../src/main/prompts/chatbot-prompt.js';
import ollamaService from '../src/main/ollama-service.js';
import { startMockOllama } from './helpers/mock-ollama.js';

const project = {
  name: 'demo', folderPath: 'C:/demo', analysisDate: '2026-01-01', mode: 'fast', overallScore: 7, analyzedFiles: 3, totalFiles: 5,
};
const scores = [{ category: 'security', score: 7 }];
const issue = {
  filePath: 'a.html', lineNumber: 4, category: 'security', severity: 'high', message: 'm', originalCode: '<img src=x onerror="steal()">', suggestedCode: null,
};

describe('main process', () => {
  it('has the same texts in both languages', () => {
    const keys = (object, prefix = '') => Object.entries(object).flatMap(([key, value]) => (
      typeof value === 'string' ? prefix + key : keys(value, `${prefix}${key}.`)
    )).sort();
    expect(keys(en)).toEqual(keys(tr));
  });

  it('never puts code from the project into the PDF page as markup', () => {
    const html = buildReportHtml(project, scores, [issue], 'en');
    expect(html).not.toContain('<img');
    expect(html).toContain('&#60;img src=x onerror=&#34;steal()&#34;&#62;');
  });

  it('warns in the reports when files were not reviewed', () => {
    expect(exportToMarkdown(project, scores, [issue], 'en')).toContain('3 of 5 files');
    expect(buildReportHtml(project, scores, [], 'tr')).toContain('5 dosyadan 3');
  });

  it('gives the chat real language counts', () => {
    expect(buildChatPrompt('hi', { languageStats: { Python: 3, Go: 1 } }, 'en')).toContain('- Python: 3 files (75.0%)');
  });

  it('fails when Ollama reports an error in the middle of a download', async () => {
    const ollama = await startMockOllama();
    const percents = [];
    await expect(ollamaService.pullModel('nope', ({ percent }) => percents.push(percent))).rejects.toThrow('no such model');
    expect(percents).toEqual([50]);
    ollama.stop();
  });
});
