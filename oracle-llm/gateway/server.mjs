import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

export const MODELS = Object.freeze({
  GEMMA_4_E2B: Object.freeze({ ollama: 'gemma4:e2b-it-qat', thinking: false }),
  QWEN3_4B: Object.freeze({ ollama: 'qwen3:4b', thinking: false }),
});
const MAX_BODY_BYTES = 64 * 1024;
const MAX_GENERATION_TOKENS = 512;
const DEFAULT_CONTEXT_TOKENS = 4096;

export function createGateway({ apiKey, upstreamBase = 'http://ollama:11434', fetchImpl = fetch, timeoutMs = 165_000 } = {}) {
  const upstream = new URL(upstreamBase);
  let generationInFlight = false;

  return async function handle(request) {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && pathname === '/health') {
      return json({ status: apiKey ? 'healthy' : 'unconfigured' });
    }
    if (!apiKey) return json({ error: { code: 'configuration_missing' } }, 503);
    if (!authorized(request, apiKey)) return unauthorized();

    if (request.method === 'GET' && pathname === '/ready') {
      try {
        const response = await fetchImpl(new URL('/api/tags', upstream), { signal: AbortSignal.timeout(3_000) });
        if (!response.ok) return json({ error: { code: 'model_runtime_unavailable' } }, 503);
        const tags = await response.json();
        const names = new Set(Array.isArray(tags.models) ? tags.models.map((model) => model.name) : []);
        const missing = Object.entries(MODELS).filter(([, model]) => !names.has(model.ollama)).map(([id]) => id);
        return missing.length ? json({ status: 'models_missing', missing }, 503) : json({ status: 'ready', models: Object.keys(MODELS) });
      } catch {
        return json({ error: { code: 'model_runtime_unavailable' } }, 503);
      }
    }
    if (request.method === 'GET' && pathname === '/models') {
      return json({ object: 'list', data: Object.keys(MODELS).map((id) => ({ id, object: 'model', owned_by: 'socialai' })) });
    }
    if (request.method !== 'POST' || pathname !== '/v1/chat/completions') return json({ error: { code: 'not_found' } }, 404);

    const declaredBytes = Number(request.headers.get('content-length') || 0);
    if (declaredBytes > MAX_BODY_BYTES) return json({ error: { code: 'request_too_large' } }, 413);
    let body;
    try {
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength > MAX_BODY_BYTES) return json({ error: { code: 'request_too_large' } }, 413);
      body = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return json({ error: { code: 'invalid_json' } }, 400);
    }
    const modelId = typeof body?.model === 'string' ? body.model : '';
    const model = Object.hasOwn(MODELS, modelId) ? MODELS[modelId] : undefined;
    if (!model || !Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 12) {
      return json({ error: { code: 'invalid_model_or_messages' } }, 400);
    }
    if (body.stream === true) return json({ error: { code: 'streaming_not_supported' } }, 400);
    if (body.messages.some((message) => !message || !['system', 'user', 'assistant'].includes(message.role)
      || typeof message.content !== 'string')) return json({ error: { code: 'invalid_messages' } }, 400);
    const maxTokens = Number(body.max_tokens ?? 360);
    if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > MAX_GENERATION_TOKENS) {
      return json({ error: { code: 'invalid_max_tokens', maximum: MAX_GENERATION_TOKENS } }, 400);
    }
    const temperature = Number(body.temperature ?? 0.45);
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
      return json({ error: { code: 'invalid_temperature' } }, 400);
    }
    if (generationInFlight) return json({ error: { code: 'model_busy' } }, 429);

    generationInFlight = true;
    try {
      const response = await fetchImpl(new URL('/api/chat', upstream), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: model.ollama,
          messages: body.messages,
          stream: false,
          think: model.thinking,
          keep_alive: '5m',
          options: { num_ctx: DEFAULT_CONTEXT_TOKENS, num_predict: maxTokens, temperature },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) return json({ error: { code: response.status === 503 ? 'model_unavailable' : 'inference_failed' } }, response.status);
      let result;
      try { result = await response.json(); }
      catch { return json({ error: { code: 'invalid_model_response' } }, 502); }
      const content = removeThinking(result?.message?.content);
      if (!content) return json({ error: { code: 'empty_model_response' } }, 502);
      return json({
        id: `chatcmpl-${crypto.randomUUID()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: body.model,
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      });
    } catch {
      return json({ error: { code: 'inference_unavailable' } }, 503);
    } finally {
      generationInFlight = false;
    }
  };
}

export function removeThinking(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
}

function authorized(request, expected) {
  const supplied = request.headers.get('authorization') || '';
  if (!supplied.startsWith('Bearer ')) return false;
  const actualBytes = Buffer.from(supplied.slice(7));
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

function unauthorized() { return json({ error: { code: 'unauthorized' } }, 401); }
function json(value, status = 200) {
  return Response.json(value, { status, headers: { 'cache-control': 'no-store' } });
}

export function startServer({ port = Number(process.env.PORT || 8080), apiKey = process.env.API_KEY,
  upstreamBase = process.env.OLLAMA_BASE_URL || 'http://ollama:11434' } = {}) {
  const handler = createGateway({ apiKey, upstreamBase });
  const server = createServer(async (incoming, outgoing) => {
    try {
      const chunks = []; let bytes = 0;
      for await (const chunk of incoming) {
        bytes += chunk.length;
        if (bytes > MAX_BODY_BYTES) {
          outgoing.writeHead(413, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          outgoing.end('{"error":{"code":"request_too_large"}}');
          return;
        }
        chunks.push(chunk);
      }
      const body = ['GET', 'HEAD'].includes(incoming.method || 'GET') ? undefined : Buffer.concat(chunks);
      const headers = new Headers();
      if (incoming.headers.authorization) headers.set('authorization', incoming.headers.authorization);
      if (incoming.headers['content-type']) headers.set('content-type', incoming.headers['content-type']);
      if (incoming.headers['content-length']) headers.set('content-length', incoming.headers['content-length']);
      const request = new Request(new URL(incoming.url || '/', `http://127.0.0.1:${port}`), {
        method: incoming.method,
        headers,
        ...(body ? { body } : {}),
      });
      const response = await handler(request);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      outgoing.writeHead(500, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      outgoing.end('{"error":{"code":"internal_error"}}');
    }
  });
  server.listen(port, '0.0.0.0');
  if (!apiKey) console.error('Gateway configuration is incomplete; inference is disabled.');
  const stop = () => server.close(() => process.exit(0));
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  return { server };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) startServer();
