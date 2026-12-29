import { describe, it, expect } from 'vitest';
import { MAX_CHUNK_CHARS, chunkFile, mergeResults } from '../src/main/chunking-service';

describe('chunking-service', () => {
  it('should return single chunk for small files', () => {
    const code = 'const x = 1;\nconsole.log(x);';
    expect(chunkFile(code, 'JavaScript')).toEqual([code]);
  });

  it('splits long files at function starts, within the limit and without losing code', () => {
    const code = Array.from({ length: 900 }, (_, i) => `function f${i}() {\n  return ${i};\n}`).join('\n');
    const chunks = chunkFile(code, 'JavaScript');
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join('\n')).toBe(code);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
      expect(chunk).toMatch(/^function/);
    }
  });

  it('splits code without line breaks, blank lines or known declarations', () => {
    for (const code of ['x'.repeat(50000), 'a: b\n'.repeat(9000), `${'y'.repeat(7000)}\n\n${'z'.repeat(11000)}\nend`]) {
      const chunks = chunkFile(code, 'YAML');
      expect(chunks.every((chunk) => chunk.length <= MAX_CHUNK_CHARS)).toBe(true);
      expect(chunks.join('').replaceAll('\n', '')).toBe(code.replaceAll('\n', ''));
    }
  });

  it('should correctly merge results from multiple chunks', () => {
    const merged = mergeResults([
      { scores: { security: 8, performance: 6 }, issues: [{ message: 'Issue 1' }] },
      { scores: { security: 10, performance: 8 }, issues: [{ message: 'Issue 2' }] },
    ]);
    expect(merged.scores).toEqual({ security: 9, performance: 7 });
    expect(merged.issues.length).toBe(2);
  });
});
