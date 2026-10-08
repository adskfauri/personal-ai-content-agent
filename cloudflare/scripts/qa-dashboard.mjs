// Disposable local QA server: in-memory SQLite, synthetic key, DRY_RUN only.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFile, readdir, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
await mkdir(resolve(root, '.wrangler'), { recursive: true });
const bundle = resolve(root, '.wrangler/qa-worker.mjs');
await build({ entryPoints: [resolve(root, 'src/index.ts')], outfile: bundle, bundle: true, platform: 'node', format: 'esm' });
const { default: worker } = await import(new URL(`file:///${bundle.replaceAll('\\', '/')}`));
const sqlite = new DatabaseSync(':memory:');
for (const file of (await readdir(resolve(root, 'migrations'))).filter(f => f.endsWith('.sql')).sort()) sqlite.exec(await readFile(resolve(root, 'migrations', file), 'utf8'));
class Statement {
  constructor(sql) { this.sql = sql; this.values = []; }
  bind(...values) { this.values = values.map(v => v === undefined ? null : v); return this; }
  async first() { return sqlite.prepare(this.sql).get(...this.values) ?? null; }
  async all() { return { results: sqlite.prepare(this.sql).all(...this.values) }; }
  async run() { return { meta: { changes: Number(sqlite.prepare(this.sql).run(...this.values).changes) } }; }
}
const DB = { prepare: sql => new Statement(sql), async batch(statements) {
  sqlite.exec('BEGIN'); try { const result = []; for (const statement of statements) result.push(await statement.run()); sqlite.exec('COMMIT'); return result; }
  catch (error) { sqlite.exec('ROLLBACK'); throw error; }
} };
const now = new Date().toISOString();
for (const risk of ['Safe', 'Review', 'Blocked']) sqlite.prepare(`INSERT INTO candidates(id,topic,title,content,scheduled_at_utc,status,risk,content_score,privacy_score,source_activity_ids,generation_type,parent_candidate_ids,created_at_utc,updated_at_utc)
VALUES(?,?,?,?,?,'Pending',?,80,0,'[]','Original','[]',?,?)`).run(`qa-${risk}`, `QA ${risk}`, `QA ${risk}`, `로컬 QA 전용 ${risk} 콘텐츠입니다. 실제 계정에는 게시되지 않습니다. 검토 버튼과 모바일 화면을 확인합니다.`, now, risk, now, now);
const env = { DB, AUTH_MODE: 'LEGACY', PERSONAL_API_KEY: 'qa-local-only', PUBLISH_MODE: 'DRY_RUN', AI_MODEL: 'qa',
  AI: { run: async () => ({ response: '로컬 QA에서 화면과 상태 전이를 확인합니다. 실제 외부 서비스에 요청하지 않고도 수정한 화면의 동작을 재현할 수 있습니다.' }) },
  ASSETS: { async fetch(request) { const path = new URL(request.url).pathname; const file = path === '/' ? 'index.html' : path.slice(1);
    if (!['index.html','app.js','styles.css','sw.js','icon.svg','manifest.webmanifest'].includes(file)) return new Response('', { status: 404 });
    const content = await readFile(resolve(root, 'public', file));
    const ext = file.split('.').at(-1); const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', webmanifest: 'application/manifest+json' };
    return new Response(content, { headers: { 'content-type': `${types[ext]}; charset=utf-8` } });
  } } };
createServer(async (req, res) => { try {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const response = await worker.fetch(new Request(`http://127.0.0.1:8789${req.url}`, { method: req.method, headers: req.headers,
    ...(['GET','HEAD'].includes(req.method) ? {} : { body: Buffer.concat(chunks) }) }), env, { waitUntil: p => p.catch(() => {}) });
  res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer()));
} catch { res.writeHead(500); res.end('QA server failure'); } }).listen(8789, '127.0.0.1', () => console.log('Disposable QA dashboard: http://127.0.0.1:8789 (DRY_RUN)'));
