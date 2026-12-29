'use strict';

// About 4000 tokens at 3 characters per token. With the instructions and the answer (NUM_PREDICT)
// this fits in NUM_CTX of ollama-service.js.
const MAX_CHUNK_CHARS = 12000;

/**
 * Language-specific regex patterns for function/class boundaries.
 * These patterns match common declaration patterns to find good split points.
 */
const BOUNDARY_PATTERNS = {
  JavaScript: [
    /^(?:export\s+)?(?:async\s+)?function\s+\w+/,
    /^(?:export\s+)?(?:const|let|var)\s+\w+\s*=\s*(?:async\s+)?\(/,
    /^(?:export\s+)?(?:const|let|var)\s+\w+\s*=\s*(?:async\s+)?function/,
    /^(?:export\s+)?class\s+\w+/,
    /^module\.exports/,
  ],
  TypeScript: [
    /^(?:export\s+)?(?:async\s+)?function\s+\w+/,
    /^(?:export\s+)?(?:const|let|var)\s+\w+\s*[=:]/,
    /^(?:export\s+)?class\s+\w+/,
    /^(?:export\s+)?interface\s+\w+/,
    /^(?:export\s+)?type\s+\w+/,
    /^(?:export\s+)?enum\s+\w+/,
  ],
  Python: [
    /^def\s+\w+/,
    /^async\s+def\s+\w+/,
    /^class\s+\w+/,
    /^@\w+/,
  ],
  Java: [
    /^\s*(?:public|private|protected|static|final|abstract)\s+.*(?:class|interface|enum)\s+\w+/,
    /^\s*(?:public|private|protected|static|final|synchronized|abstract)\s+\w+.*\s+\w+\s*\(/,
  ],
  'C#': [
    /^\s*(?:public|private|protected|internal|static|virtual|override|abstract|sealed)\s+.*(?:class|interface|struct|enum)\s+\w+/,
    /^\s*(?:public|private|protected|internal|static|virtual|override|abstract|async)\s+\w+.*\s+\w+\s*\(/,
    /^\s*namespace\s+\w+/,
  ],
  Go: [
    /^func\s+(?:\(\w+\s+\*?\w+\)\s+)?\w+\s*\(/,
    /^type\s+\w+\s+(?:struct|interface)/,
    /^package\s+\w+/,
  ],
  Rust: [
    /^(?:pub\s+)?fn\s+\w+/,
    /^(?:pub\s+)?struct\s+\w+/,
    /^(?:pub\s+)?enum\s+\w+/,
    /^(?:pub\s+)?trait\s+\w+/,
    /^(?:pub\s+)?impl\s+/,
    /^mod\s+\w+/,
  ],
  'C++': [
    /^(?:class|struct|namespace)\s+\w+/,
    /^\w+(?:::\w+)*\s+\w+\s*\(/,
    /^template\s*</,
  ],
  C: [
    /^\w+\s+\w+\s*\(/,
    /^(?:struct|enum|union|typedef)\s+/,
  ],
  Ruby: [
    /^(?:def|class|module)\s+\w+/,
  ],
  PHP: [
    /^(?:public|private|protected|static)?\s*function\s+\w+/,
    /^class\s+\w+/,
    /^namespace\s+/,
  ],
  Swift: [
    /^(?:func|class|struct|enum|protocol|extension)\s+\w+/,
    /^(?:public|private|internal|fileprivate|open)\s+(?:func|class|struct)/,
  ],
  Kotlin: [
    /^(?:fun|class|object|interface|enum\s+class)\s+\w+/,
    /^(?:public|private|internal|protected)\s+(?:fun|class)/,
  ],
  Dart: [
    /^(?:class|enum|mixin|extension)\s+\w+/,
    /^\w+\s+\w+\s*\(/,
  ],
};

/**
 * Get boundary patterns for a given language.
 * Falls back to generic patterns for unsupported languages.
 * @param {string} language
 * @returns {RegExp[]}
 */
function getBoundaryPatterns(language) {
  // Check direct match
  if (BOUNDARY_PATTERNS[language]) {
    return BOUNDARY_PATTERNS[language];
  }

  // Map some aliases
  const aliases = {
    'React': BOUNDARY_PATTERNS.JavaScript,
    'React TypeScript': BOUNDARY_PATTERNS.TypeScript,
    'Vue': BOUNDARY_PATTERNS.JavaScript,
    'Svelte': BOUNDARY_PATTERNS.JavaScript,
    'SCSS': [],
    'CSS': [],
    'HTML': [],
    'JSON': [],
    'YAML': [],
    'Markdown': [],
    'Shell': [/^function\s+\w+/, /^\w+\s*\(\)\s*\{/],
    'SQL': [/^CREATE\s+/i, /^ALTER\s+/i, /^DROP\s+/i],
  };

  return aliases[language] || [];
}

/**
 * Split file content into chunks that fit in the model's context window.
 * Cuts at a function or class start if there is one in the second half of the chunk,
 * else at a blank line there, else where the chunk is full.
 * @param {string} fileContent - The entire file content
 * @param {string} language - Programming language name
 * @returns {string[]} Array of code chunks
 */
function chunkFile(fileContent, language) {
  if (fileContent.length <= MAX_CHUNK_CHARS) return [fileContent];

  const patterns = getBoundaryPatterns(language);
  const lines = fileContent.split('\n').flatMap((line) => (
    line.length < MAX_CHUNK_CHARS ? line : line.match(new RegExp(`.{1,${MAX_CHUNK_CHARS - 1}}`, 'gs'))
  ));

  const chunks = [];
  let start = 0; // first line of the current chunk
  let size = 0;
  let boundaryCut = 0;
  let blankCut = 0;

  for (let i = 0; i < lines.length; i++) {
    while (size + lines[i].length + 1 > MAX_CHUNK_CHARS) {
      const cut = boundaryCut || blankCut || i;
      chunks.push(lines.slice(start, cut).join('\n'));
      start = cut;
      size = lines.slice(cut, i).reduce((sum, line) => sum + line.length + 1, 0);
      boundaryCut = 0;
      blankCut = 0;
    }
    if (size > MAX_CHUNK_CHARS / 2) {
      const trimmed = lines[i].trimStart();
      if (patterns.some((pattern) => pattern.test(trimmed))) boundaryCut = i;
      else if (!trimmed) blankCut = i;
    }
    size += lines[i].length + 1;
  }
  chunks.push(lines.slice(start).join('\n'));
  return chunks;
}

/**
 * Merge several results into one: average the scores, concatenate the issues.
 * @param {Array<{scores: Object, issues: Array}>} results
 * @returns {{scores: Object, issues: Array}}
 */
function mergeResults(results) {
  const byCategory = {};
  for (const { scores } of results) {
    for (const [category, score] of Object.entries(scores)) {
      (byCategory[category] ??= []).push(score);
    }
  }
  return {
    scores: Object.fromEntries(Object.entries(byCategory).map(([category, scores]) => [category, average(scores)])),
    issues: results.flatMap((result) => result.issues),
  };
}

/** Round to one decimal. */
function round1(number) {
  return Math.round(number * 10) / 10;
}

/** Average with one decimal. */
function average(numbers) {
  return round1(numbers.reduce((a, b) => a + b, 0) / numbers.length);
}

module.exports = {
  MAX_CHUNK_CHARS,
  average,
  chunkFile,
  mergeResults,
  round1,
};
