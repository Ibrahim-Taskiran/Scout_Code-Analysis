'use strict';

const OLLAMA_BASE_URL = 'http://localhost:11434';

// A request fails when no token arrives for this long. It must cover a cold model load.
const IDLE_TIMEOUT_MS = 180000;

// Ollama defaults to 4096 tokens on small GPUs and silently drops the start of a longer prompt,
// so the window is set here. MAX_CHUNK_CHARS in chunking-service.js is sized to fit it.
const NUM_CTX = 8192;
const NUM_PREDICT = 3072;

async function post(route, body, signal) {
  const response = await fetch(`${OLLAMA_BASE_URL}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    throw new Error(`Ollama API error (${response.status}): ${await response.text()}`);
  }
  return response;
}

/**
 * Yield each JSON line of a streaming Ollama response. Ollama reports late failures
 * as an {"error": "..."} line inside a 200 response, so that line throws.
 */
async function* readNdjson(response) {
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  const parse = (line) => {
    const part = JSON.parse(line);
    if (part.error) throw new Error(part.error);
    return part;
  };

  for await (const value of response.body) {
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (line.trim()) yield parse(line);
    }
  }
  if (buffer.trim()) yield parse(buffer);
}

/**
 * List all locally available models. Throws when Ollama is not reachable.
 * @returns {Promise<Array>} Array of model objects
 */
async function listModels() {
  const response = await fetch(`${OLLAMA_BASE_URL}/api/tags`, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) {
    throw new Error(`Failed to list models: ${response.status}`);
  }
  const data = await response.json();
  return (data.models || []).map((m) => ({ name: m.name, size: m.size }));
}

/**
 * Check if Ollama is running and return available models.
 * @returns {Promise<{running: boolean, models: Array}>}
 */
async function checkConnection() {
  try {
    return { running: true, models: await listModels() };
  } catch {
    return { running: false, models: [] };
  }
}

/** Whether an installed model name is the wanted one ("mistral" is stored as "mistral:latest"). */
function isSameModel(installed, wanted) {
  return installed === wanted || installed === `${wanted}:latest`;
}

/**
 * Pick the installed model to use: the wanted one, else the first installed one.
 * @param {string} wanted
 * @returns {Promise<string|undefined>} undefined when no model is installed
 */
async function pickModel(wanted) {
  const names = (await listModels()).map((m) => m.name);
  return names.find((n) => isSameModel(n, wanted)) || names[0];
}

/** Whether a parsed answer has the shape that its JSON schema asks for. */
function fitsSchema(schema, value) {
  if (schema.enum) return schema.enum.includes(value);
  if (schema.type === 'object') {
    return value !== null && typeof value === 'object'
      && schema.required.every((key) => fitsSchema(schema.properties[key], value[key]));
  }
  if (schema.type === 'array') {
    return Array.isArray(value) && value.every((item) => fitsSchema(schema.items, item));
  }
  if (schema.type === 'integer') {
    return Number.isInteger(value) && value >= schema.minimum && value <= schema.maximum;
  }
  return typeof value === schema.type;
}

async function generateText(prompt, model, schema, signal) {
  const idle = new AbortController();
  let timer;
  const restartTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(new Error(`No answer from ${model} for ${IDLE_TIMEOUT_MS / 1000} seconds`)), IDLE_TIMEOUT_MS);
  };

  restartTimer();
  try {
    const response = await post('/api/generate', {
      model,
      prompt,
      format: schema,
      think: false,
      stream: true,
      options: { temperature: 0.1, num_ctx: NUM_CTX, num_predict: NUM_PREDICT },
    }, signal ? AbortSignal.any([signal, idle.signal]) : idle.signal);

    let text = '';
    for await (const part of readNdjson(response)) {
      restartTimer();
      text += part.response || '';
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask a model for an answer in the shape of a JSON schema. An answer that does not fit is asked for once more.
 * @param {string} prompt
 * @param {string} model
 * @param {Object} schema - JSON schema, sent as Ollama's `format`
 * @param {AbortSignal} [signal]
 * @returns {Promise<Object>} The parsed answer
 */
async function generateJson(prompt, model, schema, signal) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await generateText(prompt, model, schema, signal);
    try {
      const answer = JSON.parse(text);
      if (fitsSchema(schema, answer)) return answer;
    } catch {
      // Cut-off or broken JSON: ask again
    }
  }
  throw new Error(`${model} did not return a valid answer`);
}

let activeChatController = null;

function stopChat() {
  if (activeChatController) {
    activeChatController.abort();
    activeChatController = null;
  }
}

/**
 * Stream a chat response from Ollama, calling onChunk for each token.
 * @param {string} prompt - The user message
 * @param {string} model - Model name
 * @param {number[]|null} conversationContext - Ollama context array for multi-turn chat
 * @param {Function} onChunk - Callback: ({chunk: string, done: boolean})
 * @returns {Promise<number[]|null>} Updated context for next message
 */
async function streamChat(prompt, model, conversationContext, onChunk) {
  stopChat(); // Cancel any existing active chat stream
  const controller = new AbortController();
  activeChatController = controller;

  try {
    const response = await post('/api/generate', {
      model,
      prompt,
      think: false,
      stream: true,
      context: conversationContext || undefined,
      options: { temperature: 0.6, num_ctx: NUM_CTX, num_predict: 300 },
    }, controller.signal);

    let context = conversationContext;
    for await (const part of readNdjson(response)) {
      if (part.context) context = part.context;
      onChunk({ chunk: part.response || '', done: part.done || false });
    }
    return context;
  } catch (err) {
    if (controller.signal.aborted) {
      onChunk({ chunk: '', done: true });
      return conversationContext;
    }
    throw err;
  }
}

/**
 * Pull a model from the Ollama library with progress streaming.
 * @param {string} modelName - Model name to pull
 * @param {Function} onProgress - Callback: ({status, percent})
 * @param {AbortSignal} [signal]
 */
async function pullModel(modelName, onProgress, signal) {
  const response = await post('/api/pull', { name: modelName, stream: true }, signal);
  for await (const part of readNdjson(response)) {
    onProgress({
      status: part.status || '',
      percent: part.total ? Math.round(((part.completed || 0) / part.total) * 100) : 0,
    });
  }
}

module.exports = {
  NUM_CTX,
  NUM_PREDICT,
  checkConnection,
  generateJson,
  isSameModel,
  listModels,
  pickModel,
  pullModel,
  stopChat,
  streamChat,
};
