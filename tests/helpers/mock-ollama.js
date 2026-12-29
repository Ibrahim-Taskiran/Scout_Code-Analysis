import http from 'http';

/**
 * A small Ollama stand-in on a free port. `fetch` calls to the real address are sent to it.
 * @param {Object} options
 * @param {Function} options.answer - (requestBody, requestCount) => the model's text, or a Promise of it
 * @param {string[]} options.models - Installed models
 */
export async function startMockOllama({ answer = () => '{}', models = ['test-model'] } = {}) {
  const generated = []; // body of each /api/generate call
  let aborted = 0;

  const server = http.createServer(async (req, res) => {
    if (req.url === '/api/tags') {
      return res.end(JSON.stringify({ models: models.map((name) => ({ name, size: 1 })) }));
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.url === '/api/pull') {
      return res.end('{"status":"pulling","total":10,"completed":5}\n{"error":"no such model"}\n');
    }
    generated.push(JSON.parse(body));
    res.on('close', () => { if (!res.writableEnded) aborted++; });
    const text = await answer(generated.at(-1), generated.length);
    res.end(`${JSON.stringify({ response: text })}\n${JSON.stringify({ response: '', done: true })}\n`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, options) => (
    realFetch(url.replace('http://localhost:11434', `http://127.0.0.1:${server.address().port}`), options)
  );

  return {
    generated,
    abortedCount: () => aborted,
    stop: () => {
      globalThis.fetch = realFetch;
      server.closeAllConnections();
      server.close();
    },
  };
}
