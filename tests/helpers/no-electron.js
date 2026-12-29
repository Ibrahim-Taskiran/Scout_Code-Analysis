import { createRequire } from 'module';

// The tests run in Node. Without this stand-in, require('electron') downloads the whole program.
const require = createRequire(import.meta.url);
const id = require.resolve('electron');
require.cache[id] = { id, filename: id, loaded: true, exports: {} };
