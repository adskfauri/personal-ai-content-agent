import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createGateway, removeThinking } from './server.mjs';

const key = 'gateway-secret-for-test';

function request(handle, path, { method = 'GET', body, token = key, headers = {} } = {}) {
  return handle(new Request(`http://localhost${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  }));
}

describe('Oracle LLM gateway', () => {
  it('does not require authentication for health, but refuses protected routes without a key', async () => {
    const gateway = createGateway({ apiKey: key });
    assert.deepEqual(await (await request(gateway, '/health', { token: '' })).json(), { status: 'healthy' });
    assert.equal((await request(gateway, '/models', { token: '' })).status, 401);
    assert.equal((await request(createGateway({ apiKey: '' }), '/models')).status, 503);
  });

  it('reports readiness only after both Ollama models are present', async () => {
    const fetchImpl = async () => Response.json({ models: [{ name: 'gemma4:e2b-it-qat' }, { name: 'qwen3:4b' }] });
    const response = await request(createGateway({ apiKey: key, fetchImpl }), '/ready');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ready', models: ['GEMMA_4_E2B', 'QWEN3_4B'] });

    const missing = await request(createGateway({ apiKey: key, fetchImpl: async () => Response.json({ models: [] }) }), '/ready');
    assert.equal(missing.status, 503);
    assert.deepEqual((await missing.json()).missing, ['GEMMA_4_E2B', 'QWEN3_4B']);
  });

  it('maps each public model ID to the intended Ollama tag and returns OpenAI format', async (t) => {
    for (const [model, ollamaModel] of [['GEMMA_4_E2B', 'gemma4:e2b-it-qat'], ['QWEN3_4B', 'qwen3:4b']]) {
      await t.test(model, async () => {
        let upstreamBody;
        const fetchImpl = async (_url, init) => {
          upstreamBody = JSON.parse(init.body);
          return Response.json({ model: ollamaModel, message: { role: 'assistant', thinking: 'private reasoning', content: '생성된 한국어 글' } });
        };
        const gateway = createGateway({ apiKey: key, fetchImpl });
        const response = await request(gateway, '/v1/chat/completions', {
          method: 'POST', body: { model, messages: [{ role: 'user', content: '프롬프트' }], max_tokens: 120, stream: false },
        });
        assert.equal(response.status, 200);
        assert.equal(upstreamBody.model, ollamaModel);
        assert.equal(upstreamBody.think, false);
        assert.equal(upstreamBody.options.num_ctx, 4096);
        assert.equal(upstreamBody.options.num_predict, 120);
        const result = await response.json();
        assert.equal(result.model, model);
        assert.equal(result.choices[0].message.content, '생성된 한국어 글');
        assert.equal(JSON.stringify(result).includes('private reasoning'), false);
      });
    }
  });

  it('never returns text enclosed in explicit thinking markers', async () => {
    assert.equal(removeThinking('앞부분<think>숨길 내용</think>끝부분'), '앞부분끝부분');
    assert.equal(removeThinking('<think>끝까지 닫히지 않음'), '');
    assert.equal(removeThinking('정상 답변'), '정상 답변');
  });

  it('rejects unknown models, invalid messages, streaming, and excess output tokens before inference', async () => {
    let calls = 0;
    const gateway = createGateway({ apiKey: key, fetchImpl: async () => { calls++; return Response.json({}); } });
    const invalid = [
      { model: 'another-model', messages: [{ role: 'user', content: 'x' }] },
      { model: 'QWEN3_4B', messages: [{ role: 'tool', content: 'x' }] },
      { model: 'QWEN3_4B', messages: [{ role: 'user', content: 'x' }], stream: true },
      { model: 'QWEN3_4B', messages: [{ role: 'user', content: 'x' }], max_tokens: 513 },
    ];
    for (const body of invalid) assert.equal((await request(gateway, '/v1/chat/completions', { method: 'POST', body })).status, 400);
    assert.equal(calls, 0);
  });

  it('enforces the body limit and does not expose upstream response bodies', async () => {
    const gateway = createGateway({ apiKey: key, fetchImpl: async () => new Response('upstream-secret', { status: 503 }) });
    const large = await request(gateway, '/v1/chat/completions', {
      method: 'POST', body: ' '.repeat(64 * 1024 + 1), headers: { 'content-type': 'application/json' },
    });
    assert.equal(large.status, 413);
    const failed = await request(gateway, '/v1/chat/completions', {
      method: 'POST', body: { model: 'QWEN3_4B', messages: [{ role: 'user', content: 'x' }] },
    });
    assert.equal(failed.status, 503);
    assert.equal((await failed.text()).includes('upstream-secret'), false);
  });

  it('allows only one in-flight inference', async () => {
    let release;
    const blocked = new Promise((resolve) => { release = resolve; });
    const gateway = createGateway({ apiKey: key, fetchImpl: async () => {
      await blocked;
      return Response.json({ message: { content: '완료' } });
    } });
    const first = request(gateway, '/v1/chat/completions', {
      method: 'POST', body: { model: 'GEMMA_4_E2B', messages: [{ role: 'user', content: 'x' }] },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal((await request(gateway, '/v1/chat/completions', {
      method: 'POST', body: { model: 'QWEN3_4B', messages: [{ role: 'user', content: 'x' }] },
    })).status, 429);
    release();
    assert.equal((await first).status, 200);
  });
});
